import { readFile, readlink, unlink, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'dotenv';

const backend = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const cache = resolve(backend, 'node_modules/.cache/sepetim-sandbox');
const runtimePath = resolve(cache, 'runtime.json');
let runtime;
try { runtime = JSON.parse(await readFile(runtimePath, 'utf8')); }
catch { console.log('Kaydedilmiş geçici sandbox bağlantısı yok.'); process.exit(0); }
let mismatch = false;
for (const [name, pid] of [['proxy', runtime.proxyPid], ['tunnel', runtime.tunnelPid]]) {
  if (!Number.isInteger(pid) || pid < 1) { mismatch = true; continue; }
  try {
    const args = (await readFile('/proc/' + pid + '/cmdline', 'utf8')).split('\0');
    const cwd = await readlink('/proc/' + pid + '/cwd');
    const ownProxy = args.includes('scripts/iyzico-callback-proxy.mjs') ||
      args.includes(resolve(backend, 'scripts/iyzico-callback-proxy.mjs'));
    const ownTunnel = args.includes(resolve(cache, 'cloudflared-2026.10.3')) &&
      args.includes('http://127.0.0.1:4319');
    if (cwd !== backend || (name === 'proxy' ? !ownProxy : !ownTunnel)) {
      mismatch = true;
      console.error('Süreç kimliği eşleşmedi; bu süreç durdurulmadı.');
      continue;
    }
    process.kill(pid, 'SIGTERM');
  } catch (error) {
    if (!['ENOENT', 'ESRCH'].includes(error.code)) { mismatch = true; console.error('Geçici süreç durdurulamadı.'); }
  }
}
if (!mismatch) {
  const envPath = resolve(backend, '.env');
  const source = await readFile(envPath, 'utf8');
  if (parse(source).IYZICO_SANDBOX_CALLBACK_BASE_URL === runtime.callbackBaseUrl) {
    const next = source.replace(/^(?:export\s+)?IYZICO_SANDBOX_CALLBACK_BASE_URL=.*$/m, 'IYZICO_SANDBOX_CALLBACK_BASE_URL=""');
    if (await readFile(envPath, 'utf8') !== source) throw new Error('.env değişti; üzerine yazılmadı.');
    await writeFile(envPath, next, { mode: 0o600 });
  }
  await unlink(runtimePath);
  console.log('Geçici HTTPS bağlantısı ve callback aracı durduruldu; anahtarların korundu.');
  console.log('Backend’i yeniden başlatınca ödeme kurulumu kapalı görünecek.');
} else {
  process.exitCode = 1;
}
