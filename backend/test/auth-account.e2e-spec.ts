import { createHash, randomBytes } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request, { type Response } from 'supertest';
import type { App } from 'supertest/types.js';
import { vi } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { configureApplication } from '../src/configure-app.js';
import { PrismaService } from '../src/prisma/prisma.service.js';

const origin = 'http://localhost:5173';
const mailpitUrl = 'http://127.0.0.1:8025/api/v1/send';
const account = {
  name: 'Tarık Kahraman',
  email: 'hesap@example.test',
  password: 'İlk uzun Sepetim parolası!',
};
const newPassword = 'Y3ni-8x!';

function sessionCookie(response: Response): string {
  const cookies: unknown = response.headers['set-cookie'];
  const cookie: unknown = Array.isArray(cookies) ? cookies[0] : undefined;
  if (typeof cookie !== 'string') throw new Error('Oturum çerezi bulunamadı.');
  return cookie.split(';')[0];
}

describe('Account settings and password recovery (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let deliveries: Array<{ url: string; body: string }>;

  beforeEach(async () => {
    vi.stubEnv('APP_ORIGIN', origin);
    deliveries = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
      const url =
        typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.href
            : input.url;
      if (url !== mailpitUrl || typeof init?.body !== 'string') {
        return Promise.reject(new Error('Unexpected outbound fetch'));
      }
      deliveries.push({ url, body: init.body });
      return Promise.resolve(new globalThis.Response(null, { status: 200 }));
    });

    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    configureApplication(app);
    await app.init();
    prisma = app.get(PrismaService);
    await prisma.authSession.deleteMany();
    await prisma.user.deleteMany();
  });

  afterEach(async () => {
    try {
      if (prisma) {
        await prisma.authSession.deleteMany();
        await prisma.user.deleteMany();
      }
    } finally {
      await app?.close();
      vi.restoreAllMocks();
      vi.unstubAllEnvs();
    }
  });

  function register() {
    return post('/auth/register', account);
  }

  function login(password = account.password) {
    return post('/auth/login', { email: account.email, password });
  }

  function post(path: string, body: object) {
    return request(app.getHttpServer())
      .post(path)
      .set('Origin', origin)
      .send(body);
  }

  function profile(name: string) {
    return request(app.getHttpServer())
      .patch('/auth/profile')
      .set('Origin', origin)
      .send({ name });
  }

  function me(cookie: string) {
    return request(app.getHttpServer()).get('/auth/me').set('Cookie', cookie);
  }

  async function issueReset(email = account.email, deliveryCount = 1) {
    const response = await post('/auth/forgot-password', { email }).expect(204);
    expect(response.text).toBe('');
    await vi.waitFor(() => expect(deliveries).toHaveLength(deliveryCount));

    const delivery = deliveries[deliveryCount - 1];
    const payload: unknown = JSON.parse(delivery.body);
    expect(payload).toMatchObject({
      To: [{ Email: account.email }],
      Subject: 'Sepetim parola sıfırlama',
    });
    if (
      typeof payload !== 'object' ||
      payload === null ||
      !('Text' in payload) ||
      typeof payload.Text !== 'string'
    ) {
      throw new Error('Parola sıfırlama e-postası metni bulunamadı.');
    }
    const url = payload.Text.split('\n').find((line) =>
      line.startsWith(origin),
    );
    if (!url) throw new Error('Sıfırlama bağlantısı bulunamadı.');
    const parsedUrl = new URL(url);
    expect(parsedUrl.origin).toBe(origin);
    expect(parsedUrl.search).toBe('');
    const token = new URLSearchParams(parsedUrl.hash.slice(1)).get(
      'resetPassword',
    );
    if (!token) throw new Error('Parola sıfırlama anahtarı bulunamadı.');
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/u);
    return token;
  }

  it('updates only the authenticated user profile and persists the trimmed name', async () => {
    await profile('Yetkisiz kullanıcı').expect(401);
    const registration = await register().expect(201);
    const cookie = sessionCookie(registration);

    await profile(' A ').set('Cookie', cookie).expect(400);
    await request(app.getHttpServer())
      .patch('/auth/profile')
      .set('Origin', origin)
      .set('Cookie', cookie)
      .send({ name: 'Yeni Ad', email: 'diger@example.test', role: 'ADMIN' })
      .expect(400);

    const response = await profile('  Yeni Ad Soyad  ')
      .set('Cookie', cookie)
      .expect(200);
    expect(response.body).toEqual(
      expect.objectContaining({
        name: 'Yeni Ad Soyad',
        email: account.email,
        role: 'CUSTOMER',
      }),
    );
    expect(Object.keys(response.body as object).sort()).toEqual([
      'email',
      'id',
      'name',
      'role',
    ]);
    await me(cookie).expect(200).expect(response.body);
  });

  it('requires the current password, rotates the current session and revokes other sessions', async () => {
    const registration = await register().expect(201);
    const currentCookie = sessionCookie(registration);
    const otherCookie = sessionCookie(await login().expect(200));
    const resetToken = await issueReset();

    await post('/auth/change-password', {
      currentPassword: 'Yanlış parola',
      newPassword,
    })
      .set('Cookie', currentCookie)
      .expect(400);
    await me(currentCookie).expect(200);
    await me(otherCookie).expect(200);

    const response = await post('/auth/change-password', {
      currentPassword: account.password,
      newPassword,
    })
      .set('Cookie', currentCookie)
      .expect(200);
    const rotatedCookie = sessionCookie(response);
    expect(rotatedCookie).not.toBe(currentCookie);
    expect(response.body).toEqual(registration.body);
    await me(currentCookie).expect(401);
    await me(otherCookie).expect(401);
    await me(rotatedCookie).expect(200).expect(registration.body);
    await post('/auth/reset-password', {
      token: resetToken,
      newPassword,
    }).expect(400);
    await login().expect(401);
    await login(newPassword).expect(200);
  });

  it('returns the same empty forgot response for registered and unknown emails', async () => {
    await register().expect(201);
    const unknown = await post('/auth/forgot-password', {
      email: 'yok@example.test',
    }).expect(204);
    expect(unknown.text).toBe('');

    await issueReset(' HESAP@EXAMPLE.TEST ');
    expect(deliveries).toHaveLength(1);
  });

  it('stores only a hash, allows a reset once, and revokes all original sessions', async () => {
    const first = sessionCookie(await register().expect(201));
    const second = sessionCookie(await login().expect(200));
    const token = await issueReset();
    const saved = await prisma.passwordResetToken.findFirstOrThrow();
    expect(saved.tokenHash).toBe(
      createHash('sha256').update(token).digest('hex'),
    );
    expect(saved.tokenHash).not.toBe(token);
    expect(saved.expiresAt.getTime()).toBeGreaterThan(Date.now());

    const reset = await post('/auth/reset-password', { token, newPassword })
      .set('Cookie', first)
      .expect(204);
    expect(sessionCookie(reset)).toBe('sepetim_session=');
    await me(first).expect(401);
    await me(second).expect(401);
    expect(await prisma.passwordResetToken.count()).toBe(0);
    await post('/auth/reset-password', { token, newPassword }).expect(400);
    await login().expect(401);
    await login(newPassword).expect(200);
  });

  it('accepts only the latest unexpired reset token', async () => {
    await register().expect(201);
    const oldToken = await issueReset();
    const newToken = await issueReset(account.email, 2);
    expect(newToken).not.toBe(oldToken);
    await post('/auth/reset-password', { token: oldToken, newPassword }).expect(
      400,
    );

    await prisma.passwordResetToken.updateMany({
      data: { expiresAt: new Date(Date.now() - 1_000) },
    });
    await post('/auth/reset-password', { token: newToken, newPassword }).expect(
      400,
    );
    await login().expect(200);
  });

  it('accepts only one of two simultaneous submissions using the same reset token', async () => {
    await register().expect(201);
    const token = await issueReset();
    const responses = await Promise.all([
      post('/auth/reset-password', { token, newPassword }),
      post('/auth/reset-password', { token, newPassword }),
    ]);
    expect(
      responses
        .map((response) => response.status)
        .sort((left, right) => left - right),
    ).toEqual([204, 400]);
    expect(await prisma.passwordResetToken.count()).toBe(0);
  });

  it('rejects CSRF and throttles reset guesses', async () => {
    const body = { token: randomBytes(32).toString('base64url'), newPassword };
    await request(app.getHttpServer())
      .post('/auth/reset-password')
      .set('Origin', 'https://other.example')
      .set('Sec-Fetch-Site', 'cross-site')
      .send(body)
      .expect(403);

    for (let attempt = 0; attempt < 5; attempt += 1) {
      await post('/auth/reset-password', body).expect(400);
    }
    await post('/auth/reset-password', body).expect(429);
  });
});
