import { readFile, writeFile, rename, unlink } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Writable } from 'node:stream';
import { createInterface } from 'node:readline/promises';
import { config } from 'dotenv';
import { readIyzicoConfig } from '../dist/orders/iyzico.config.js';

const backend = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const envPath = resolve(backend, '.env');
const temporary = resolve(backend, '.env.iyzico-write');
const before = await readFile(envPath, 'utf8');
config({ path: envPath, override: true, quiet: true });
if (!process.stdin.isTTY || !process.stdout.isTTY) {
  console.error('Bu komutu kendi WSL terminalinde çalıştırmalısın.');
  process.exit(1);
}
let hidden = false;
let temporaryCreated = false;
const output = new Writable({ write(chunk, encoding, done) {
  if (!hidden) process.stdout.write(chunk, encoding);
  done();
} });
const reader = createInterface({ input: process.stdin, output, terminal: true });
reader.on('SIGINT', () => { reader.close(); process.stdout.write('\n'); process.exit(130); });
async function secret(prompt) {
  process.stdout.write(prompt);
  hidden = true;
  try { return (await reader.question('')).trim(); }
  finally { hidden = false; process.stdout.write('\n'); }
}
function setVariable(source, name, value) {
  const line = name + '=' + JSON.stringify(value);
  const pattern = new RegExp('^(?:export\\s+)?' + name + '=.*$', 'm');
  return pattern.test(source) ? source.replace(pattern, () => line) : source.replace(/\s*$/, '\n') + line + '\n';
}
try {
  console.log('İyzico Sandbox kurulumu. Anahtarlar ekranda gösterilmez ve sohbete gönderilmez.');
  console.log('Sandbox paneli: Ayarlar > Firma Ayarları > API Anahtarları.');
  const apiKey = await secret('Sandbox API Key: ');
  const secretKey = await secret('Sandbox Secret Key: ');
  if (![apiKey, secretKey].every((value) => /^sandbox-[A-Za-z0-9_-]+$/.test(value) && value.length <= 256)) {
    throw new Error('Yalnız sandbox- ile başlayan test anahtarları kullanılabilir.');
  }
  const existingCallback = process.env.IYZICO_SANDBOX_CALLBACK_BASE_URL || '';
  const enteredCallback = (await reader.question('HTTPS ödeme dönüş adresi (henüz yoksa boş bırak): ')).trim();
  const callbackBaseUrl = enteredCallback || existingCallback;
  const appOrigin = process.env.APP_ORIGIN || 'http://localhost:5173';
  const proposed = {
    IYZICO_SANDBOX_API_KEY: apiKey,
    IYZICO_SANDBOX_SECRET_KEY: secretKey,
    IYZICO_SANDBOX_CALLBACK_BASE_URL: callbackBaseUrl,
    APP_ORIGIN: appOrigin,
    ENABLE_PAYMENT_SIMULATION: 'false',
  };
  for (const [name, value] of Object.entries(proposed)) process.env[name] = value;
  if (callbackBaseUrl) readIyzicoConfig();
  let next = before;
  for (const [name, value] of Object.entries(proposed)) next = setVariable(next, name, value);
  if ((await readFile(envPath, 'utf8')) !== before) throw new Error('.env bu sırada değişti; üzerine yazılmadı. Komutu tekrar çalıştır.');
  await writeFile(temporary, next, { mode: 0o600, flag: 'wx' });
  temporaryCreated = true;
  await rename(temporary, envPath);
  temporaryCreated = false;
  console.log('Sandbox bilgileri yalnız yerel backend/.env dosyasına kaydedildi.');
  console.log(callbackBaseUrl ? 'Backend yeniden başlatılınca sandbox ödeme açılabilir.' : 'HTTPS dönüş adresi eklenene kadar ödeme kurulumu eksik görünecek; anahtarların kaydedildi.');
} catch (error) {
  if (temporaryCreated) await unlink(temporary).catch(() => {});
  console.error(error instanceof Error && error.message.includes('Sandbox') ? 'Sandbox ayarları geçersiz; dosya değiştirilmedi.' : 'Kurulum tamamlanamadı; anahtarlar gösterilmedi. Bilgileri ve terminali kontrol edip tekrar dene.');
  process.exitCode = 1;
} finally {
  reader.close();
}
