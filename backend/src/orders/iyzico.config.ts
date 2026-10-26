import { ServiceUnavailableException } from '@nestjs/common';
import { isIP } from 'node:net';

export type IyzicoConfig = {
  apiKey: string;
  secretKey: string;
  callbackBaseUrl: string;
  appOrigin: string;
};

const unavailableMessage = 'iyzico Sandbox yapılandırması eksik veya geçersiz.';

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

export function readIyzicoConfig(): IyzicoConfig {
  const apiKey = credential('IYZICO_SANDBOX_API_KEY');
  const secretKey = credential('IYZICO_SANDBOX_SECRET_KEY');
  const callback = parsedUrl(
    process.env.IYZICO_SANDBOX_CALLBACK_BASE_URL?.trim(),
  );
  if (callback.protocol !== 'https:' || !publicHostname(callback.hostname))
    return unavailable();
  const app = parsedUrl(process.env.APP_ORIGIN?.trim());
  const localDevelopment =
    process.env.NODE_ENV !== 'production' &&
    app.protocol === 'http:' &&
    ['localhost', '127.0.0.1'].includes(app.hostname) &&
    app.port === '5173';
  if ((app.protocol !== 'https:' && !localDevelopment) || app.pathname !== '/')
    return unavailable();
  return {
    apiKey,
    secretKey,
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
