import { ServiceUnavailableException } from '@nestjs/common';
import { isIP } from 'node:net';

export type IyzicoConfig = {
  apiKey: string;
  secretKey: string;
  callbackBaseUrl: string;
  appOrigin: string;
};

const unavailableMessage = 'iyzico Sandbox yapılandırması eksik veya geçersiz.';
const developmentAppOrigins = [
  'http://localhost:5173',
  'http://127.0.0.1:5173',
];

export function allowsIyzicoReturnOrigin(
  configuredOrigin: string,
  candidate: string,
): boolean {
  return (
    candidate === configuredOrigin ||
    (process.env.NODE_ENV !== 'production' &&
      developmentAppOrigins.includes(configuredOrigin) &&
      developmentAppOrigins.includes(candidate))
  );
}

function unavailable(): never {
  throw new ServiceUnavailableException(unavailableMessage);
}

function credential(name: string): string {
  const value = process.env[name]?.trim();
  if (!value || value.length > 256 || !/^sandbox-[A-Za-z0-9_-]+$/u.test(value))
    return unavailable();
  return value;
}

function parsedUrl(value: string | undefined): URL {
  if (
    !value ||
    value.length > 2048 ||
    value.includes('?') ||
    value.includes('#')
  )
    return unavailable();
  try {
    const url = new URL(value);
    if (url.username || url.password) return unavailable();
    return url;
  } catch {
    return unavailable();
  }
}

function publicHostname(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/gu, '');
  const version = isIP(host);
  if (version === 4) {
    const [a, b, c] = host.split('.').map(Number);
    return !(
      a === 0 ||
      a === 10 ||
      a === 127 ||
      a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && (b === 168 || (b === 0 && (c === 0 || c === 2)))) ||
      (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) ||
      (a === 203 && b === 0 && c === 113)
    );
  }
  if (version === 6) {
    const first = Number.parseInt(host.split(':')[0], 16);
    return first >= 0x2000 && first <= 0x3fff && !host.startsWith('2001:db8:');
  }
  return (
    host.includes('.') &&
    !host.endsWith('.') &&
    !/(?:^|\.)(?:localhost|local|internal|invalid|test|onion)$/u.test(host) &&
    !host.endsWith('.home.arpa')
  );
}

export function readIyzicoCredentials() {
  return {
    apiKey: credential('IYZICO_SANDBOX_API_KEY'),
    secretKey: credential('IYZICO_SANDBOX_SECRET_KEY'),
  };
}

export function readIyzicoConfig(): IyzicoConfig {
  const credentials = readIyzicoCredentials();
  const callback = parsedUrl(
    process.env.IYZICO_SANDBOX_CALLBACK_BASE_URL?.trim(),
  );
  if (callback.protocol !== 'https:' || !publicHostname(callback.hostname))
    return unavailable();
  const app = parsedUrl(process.env.APP_ORIGIN?.trim());
  const localDevelopment =
    process.env.NODE_ENV !== 'production' &&
    developmentAppOrigins.includes(app.origin);
  if ((app.protocol !== 'https:' && !localDevelopment) || app.pathname !== '/')
    return unavailable();
  return {
    ...credentials,
    callbackBaseUrl: callback.href.replace(/\/+$/u, ''),
    appOrigin: app.origin,
  };
}

export function sandboxConfiguration(): {
  configured: boolean;
  message: string;
} {
  try {
    readIyzicoConfig();
    return {
      configured: true,
      message: 'iyzico Sandbox ödeme kullanıma hazır.',
    };
  } catch {
    return { configured: false, message: unavailableMessage };
  }
}

export const unavailableCallbackMessage =
  'iyzico ödeme dönüş bağlantısı kapalı. Backend klasöründe npm run sandbox:start komutunu çalıştırıp backend’i yeniden başlat.';

export async function isIyzicoCallbackReady(
  callbackBaseUrl: string,
): Promise<boolean> {
  // Only the local Quick Tunnel uses Sepetim's restricted callback proxy.
  if (!/^https:\/\/[a-z0-9-]+\.trycloudflare\.com$/u.test(callbackBaseUrl))
    return true;
  try {
    const response = await fetch(callbackBaseUrl + '/', {
      redirect: 'error',
      signal: AbortSignal.timeout(3_000),
    });
    await response.body?.cancel();
    return (
      response.status === 404 &&
      response.headers.get('x-sepetim-callback-proxy') === '1'
    );
  } catch {
    return false;
  }
}
