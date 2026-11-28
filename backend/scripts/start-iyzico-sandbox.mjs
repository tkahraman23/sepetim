import { execFile, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import {
  access,
  mkdir,
  open,
  readFile,
  rename,
  stat,
  unlink,
  writeFile,
} from 'node:fs/promises';
import { delimiter, dirname, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { parse } from 'dotenv';

const backend = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const legacyBinary = resolve(
  backend,
  'node_modules/.cache/sepetim-sandbox/cloudflared-2026.10.3',
);
const stateDir = resolve(backend, '.sandbox-runtime');
const envPath = resolve(backend, '.env');
const runtimePath = resolve(stateDir, 'runtime.json');
const setting =
  /^(?:export[ \t]+)?IYZICO_SANDBOX_CALLBACK_BASE_URL[ \t]*=[^\r\n]*/mu;
const hostnamePattern = /https:\/\/[a-z0-9-]+\.trycloudflare\.com\b/u;
const proxyAddress = 'http://127.0.0.1:4319';
const children = [];

const childEnv = { ...process.env, IYZICO_CALLBACK_PROXY_PORT: '4319' };
delete childEnv.DATABASE_URL;
delete childEnv.IYZICO_SANDBOX_API_KEY;
delete childEnv.IYZICO_SANDBOX_SECRET_KEY;

async function findCloudflared() {
  const candidates = (process.env.PATH ?? '')
    .split(delimiter)
    .filter(Boolean)
    .map((directory) => resolve(backend, directory, 'cloudflared'));

  for (const candidate of [...candidates, legacyBinary]) {
    try {
      if (!(await stat(candidate)).isFile()) continue;
      await access(candidate, constants.X_OK);
      return candidate;
    } catch (error) {
      if (!['ENOENT', 'ENOTDIR', 'EACCES'].includes(error.code)) throw error;
    }
  }

  throw new Error(
    'cloudflared bulunamadı. Resmî Linux sürümünü WSL PATH üzerinde kur: https://developers.cloudflare.com/tunnel/downloads/',
  );
}

async function launch(command, args, logName) {
  const logPath = resolve(stateDir, logName);
  const log = await open(logPath, 'w', 0o600);
  try {
    const child = spawn(command, args, {
      cwd: backend,
      env: childEnv,
      detached: true,
      stdio: ['ignore', log.fd, log.fd],
    });
    const entry = { child, logPath, error: false };
    children.push(entry);
    child.once('error', () => {
      entry.error = true;
    });
    return entry;
  } finally {
    await log.close();
  }
}

const exec = promisify(execFile);
let lastProbe = '';

async function ready(address) {
  try {
    const { stdout } = await exec(
      'curl',
      [
        '--silent',
        '--show-error',
        '--max-time',
        '5',
        '--dump-header',
        '-',
        '--output',
        '/dev/null',
        address + '/',
      ],
      { timeout: 6_000, maxBuffer: 32_768 },
    );
    const status = stdout.match(/^HTTP\/\S+ (\d+)/mu)?.[1];
    lastProbe = status ? 'HTTP ' + status : 'HTTP yanıtı alınamadı';
    return (
      status === '404' &&
      /^x-sepetim-callback-proxy:[ \t]*1\r?$/imu.test(stdout)
    );
  } catch (error) {
    lastProbe = 'bağlantı kodu ' + (error.code ?? 'bilinmiyor');
    return false;
  }
}

async function replace(path, content) {
  const temporary = path + '.' + randomUUID();
  try {
    await writeFile(temporary, content, { flag: 'wx', mode: 0o600 });
    await rename(temporary, path);
  } finally {
    await unlink(temporary).catch((error) => {
      if (error.code !== 'ENOENT') throw error;
    });
  }
}

function stop() {
  for (const { child } of children) child.kill('SIGTERM');
}

process.once('SIGINT', () => {
  stop();
  process.exit(130);
});
process.once('SIGTERM', () => {
  stop();
  process.exit(143);
});

try {
  const source = await readFile(envPath, 'utf8');
  const env = parse(source);
  if (
    !['IYZICO_SANDBOX_API_KEY', 'IYZICO_SANDBOX_SECRET_KEY'].every((key) =>
      /^sandbox-[A-Za-z0-9_-]+$/u.test(env[key] ?? ''),
    )
  )
    throw new Error(
      'Önce npm run setup:iyzico-sandbox ile Sandbox anahtarlarını kaydet.',
    );
  const binary = await findCloudflared();
  if (await ready(proxyAddress))
    throw new Error(
      'Yerel callback aracı zaten çalışıyor. Yenilemek için önce npm run sandbox:stop çalıştır.',
    );

  await mkdir(stateDir, { recursive: true, mode: 0o700 });
  const proxy = await launch(
    process.execPath,
    ['scripts/iyzico-callback-proxy.mjs'],
    'callback-proxy.log',
  );
  for (let attempt = 0; !(await ready(proxyAddress)); attempt++) {
    if (proxy.error || proxy.child.exitCode !== null || attempt === 19)
      throw new Error('Kısıtlı callback aracı başlatılamadı.');
    await delay(150);
  }

  const tunnel = await launch(
    binary,
    ['tunnel', '--no-autoupdate', '--protocol', 'http2', '--url', proxyAddress],
    'cloudflared.log',
  );
  console.log('Geçici HTTPS dönüş adresi doğrulanıyor…');
  const deadline = Date.now() + 95_000;
  let address;
  while (Date.now() < deadline) {
    if (tunnel.error || tunnel.child.exitCode !== null)
      throw new Error('Cloudflare tüneli başlatılamadı.');
    const log = await readFile(tunnel.logPath, 'utf8');
    const candidate = log.match(hostnamePattern)?.[0];
    if (
      candidate &&
      log.includes('Registered tunnel connection') &&
      (await ready(candidate))
    ) {
      address = candidate;
      break;
    }
    await delay(2_000);
  }
  if (!address)
    throw new Error(
      'Yeni HTTPS dönüş adresi zamanında yanıt vermedi (' + lastProbe + ').',
    );
  if ((await readFile(envPath, 'utf8')) !== source)
    throw new Error('Yerel ayarlar bu sırada değişti. Komutu tekrar çalıştır.');

  const line = 'IYZICO_SANDBOX_CALLBACK_BASE_URL="' + address + '"';
  const next = setting.test(source)
    ? source.replace(setting, line)
    : source.trimEnd() + '\n' + line + '\n';
  await replace(
    runtimePath,
    JSON.stringify({
      proxyPid: proxy.child.pid,
      tunnelPid: tunnel.child.pid,
      tunnelBinary: binary,
      callbackBaseUrl: address,
    }),
  );
  await replace(envPath, next);
  for (const { child } of children) child.unref();
  console.log('Geçici dönüş bağlantısı hazır. Backend’i yeniden başlat.');
} catch (error) {
  stop();
  console.error(
    error instanceof Error ? error.message : 'Sandbox dönüşü başlatılamadı.',
  );
  process.exitCode = 1;
}
