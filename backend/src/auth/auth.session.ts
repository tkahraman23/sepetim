import { createHash } from 'node:crypto';
import type { CookieOptions } from 'express';

export const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export function sessionCookieName(): string {
  return process.env.NODE_ENV === 'production'
    ? '__Host-sepetim_session'
    : 'sepetim_session';
}

export function sessionCookieOptions(): CookieOptions {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
  };
}

export function hashSessionToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function readSessionToken(
  header: string | undefined,
): string | undefined {
  const prefix = `${sessionCookieName()}=`;
  const cookies = (header ?? '')
    .split(';')
    .map((part) => part.trim())
    .filter((part) => part.startsWith(prefix));
  if (cookies.length !== 1) return undefined;
  const token = cookies[0].slice(prefix.length);
  return /^[A-Za-z0-9_-]{43}$/u.test(token) ? token : undefined;
}
