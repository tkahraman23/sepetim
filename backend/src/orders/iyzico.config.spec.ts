import { ServiceUnavailableException } from '@nestjs/common';
import { readIyzicoConfig, sandboxConfiguration } from './iyzico.config.js';

const configured = {
  IYZICO_SANDBOX_API_KEY: 'sandbox-unit-api',
  IYZICO_SANDBOX_SECRET_KEY: 'sandbox-unit-secret',
  IYZICO_SANDBOX_CALLBACK_BASE_URL: 'https://backend.example.com/api/',
  APP_ORIGIN: 'http://localhost:5173',
};

beforeEach(() => {
  vi.stubEnv('NODE_ENV', 'test');
  for (const [key, value] of Object.entries(configured)) vi.stubEnv(key, value);
});
afterEach(() => vi.unstubAllEnvs());

it('reads only Sandbox credentials and canonical callback/application URLs', () => {
  expect(readIyzicoConfig()).toEqual({
    apiKey: configured.IYZICO_SANDBOX_API_KEY,
    secretKey: configured.IYZICO_SANDBOX_SECRET_KEY,
    callbackBaseUrl: 'https://backend.example.com/api',
    appOrigin: 'http://localhost:5173',
  });
  expect(sandboxConfiguration().configured).toBe(true);
});

it.each(Object.keys(configured))('fails closed when %s is missing', (key) => {
  vi.stubEnv(key, undefined);
  expect(() => readIyzicoConfig()).toThrow(ServiceUnavailableException);
  expect(sandboxConfiguration()).toEqual({
    configured: false,
    message: 'iyzico Sandbox yapılandırması eksik veya geçersiz.',
  });
});

it.each([
  'live-secret',
  'sandbox-',
  'sandbox-secret&other:value',
  'sandbox-secret value',
])('rejects non-Sandbox or malformed credentials: %s', (value) => {
  vi.stubEnv('IYZICO_SANDBOX_SECRET_KEY', value);
  expect(() => readIyzicoConfig()).toThrow(ServiceUnavailableException);
});

it.each([
  'http://backend.example.com',
  'https://localhost',
  'https://127.0.0.1',
  'https://10.2.3.4',
  'https://192.168.1.10',
  'https://[::1]',
  'https://[::ffff:7f00:1]',
  'https://backend.local',
  'https://internal',
  'https://user:password@backend.example.com',
  'https://backend.example.com?token=secret',
  'https://backend.example.com#fragment',
])('rejects a nonpublic or unsafe callback base: %s', (value) => {
  vi.stubEnv('IYZICO_SANDBOX_CALLBACK_BASE_URL', value);
  expect(() => readIyzicoConfig()).toThrow(ServiceUnavailableException);
});

it('allows a public HTTPS application origin and loopback development on port 5173', () => {
  vi.stubEnv('APP_ORIGIN', 'https://shop.example.com/');
  expect(readIyzicoConfig().appOrigin).toBe('https://shop.example.com');
  vi.stubEnv('APP_ORIGIN', 'http://127.0.0.1:5173');
  expect(readIyzicoConfig().appOrigin).toBe('http://127.0.0.1:5173');
});

it.each([
  'http://shop.example.com',
  'http://localhost:5174',
  'http://localhost:3000',
  'https://shop.example.com/path',
  'https://shop.example.com?redirect=other',
  'https://user:password@shop.example.com',
])('rejects an unsafe application origin: %s', (value) => {
  vi.stubEnv('APP_ORIGIN', value);
  expect(() => readIyzicoConfig()).toThrow(ServiceUnavailableException);
});

it('rejects plain HTTP loopback in production without exposing environment values', () => {
  vi.stubEnv('NODE_ENV', 'production');
  expect(() => readIyzicoConfig()).toThrow(ServiceUnavailableException);
  const serialized = JSON.stringify(sandboxConfiguration());
  expect(serialized).not.toContain(configured.IYZICO_SANDBOX_API_KEY);
  expect(serialized).not.toContain(configured.IYZICO_SANDBOX_SECRET_KEY);
});
