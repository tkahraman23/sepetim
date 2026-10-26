import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';

const PARAMETERS = { N: 131_072, r: 8, p: 1, maxmem: 256 * 1024 * 1024 };
const PREFIX = 'scrypt:131072:8:1:';

function derive(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, 32, PARAMETERS, (error, key) => {
      if (error) reject(error);
      else resolve(key);
    });
  });
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await derive(password, salt);
  return `${PREFIX}${salt.toString('hex')}:${key.toString('hex')}`;
}

export async function verifyPassword(
  password: string,
  storedHash?: string,
): Promise<boolean> {
  const parts = storedHash?.startsWith(PREFIX)
    ? storedHash.slice(PREFIX.length).split(':')
    : [];
  const valid =
    parts.length === 2 &&
    /^[a-f0-9]{32}$/u.test(parts[0]) &&
    /^[a-f0-9]{64}$/u.test(parts[1]);
  // Olmayan kullanıcı için de aynı maliyetle doğrulama yapılır.
  const salt = Buffer.from(valid ? parts[0] : '00'.repeat(16), 'hex');
  const expected = Buffer.from(valid ? parts[1] : '00'.repeat(32), 'hex');
  const actual = await derive(password, salt);
  return timingSafeEqual(actual, expected) && valid;
}
