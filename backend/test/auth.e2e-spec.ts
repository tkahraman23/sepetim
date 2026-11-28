import { createHash } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request, { type Response } from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { AuthService } from '../src/auth/auth.service.js';
import { verifyPassword } from '../src/auth/password.js';
import { configureApplication } from '../src/configure-app.js';
import { PrismaService } from '../src/prisma/prisma.service.js';

const origin = 'http://localhost:5173';
const cookieName = 'sepetim_session';
const account = {
  name: 'Tarık Kahraman',
  email: 'tarik@example.com',
  password: 'Sepetim için uzun parola!',
};

function getSessionCookie(response: Response): string {
  const cookies: unknown = response.headers['set-cookie'];

  if (!Array.isArray(cookies)) {
    throw new Error('Oturum çerezi oluşturulmadı.');
  }

  const cookie: unknown = cookies.find(
    (value: unknown) =>
      typeof value === 'string' && value.startsWith(`${cookieName}=`),
  );

  if (typeof cookie !== 'string') {
    throw new Error('Oturum çerezi bulunamadı.');
  }

  return cookie;
}

function cookieHeader(response: Response): string {
  return getSessionCookie(response).split(';')[0];
}

describe('Authentication (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let auth: AuthService;

  beforeEach(async () => {
    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    configureApplication(app);
    await app.init();

    prisma = app.get<PrismaService>(PrismaService);
    auth = app.get<AuthService>(AuthService);

    await prisma.authSession.deleteMany();
    await prisma.user.deleteMany();
  });

  function register(body: object = account) {
    return request(app.getHttpServer())
      .post('/auth/register')
      .set('Origin', origin)
      .send(body);
  }

  function login(
    body: object = { email: account.email, password: account.password },
  ) {
    return request(app.getHttpServer())
      .post('/auth/login')
      .set('Origin', origin)
      .send(body);
  }

  it('registers a normalized customer with an eight-character password and stores its hash', async () => {
    const password = 'aB1cD2e!';
    const response = await register({
      ...account,
      email: '  TARIK@EXAMPLE.COM  ',
      password,
    }).expect(201);

    const user = await prisma.user.findUniqueOrThrow({
      where: { email: account.email },
    });

    expect(response.body).toEqual({
      id: user.id,
      name: account.name,
      email: account.email,
      role: 'CUSTOMER',
    });
    expect(user.isActive).toBe(true);
    expect(user.passwordHash).not.toBe(password);
    expect(await verifyPassword(password, user.passwordHash)).toBe(true);
  });

  it('uses a different password salt for each account', async () => {
    await register().expect(201);
    await register({ ...account, email: 'other@example.com' }).expect(201);

    const users = await prisma.user.findMany({ orderBy: { id: 'asc' } });

    expect(users).toHaveLength(2);
    expect(users[0].passwordHash).not.toBe(users[1].passwordHash);
    expect(await verifyPassword(account.password, users[1].passwordHash)).toBe(
      true,
    );
  });

  it('issues an HttpOnly same-site cookie and stores only the token hash', async () => {
    const response = await register().expect(201);
    const cookie = getSessionCookie(response);
    const token = cookieHeader(response).slice(cookieName.length + 1);

    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(cookie).toMatch(/;\s*HttpOnly(?:;|$)/i);
    expect(cookie).toMatch(/;\s*SameSite=Lax(?:;|$)/i);
    expect(cookie).toMatch(/;\s*Path=\/(?:;|$)/i);
    expect(cookie).not.toMatch(/;\s*Secure(?:;|$)/i);

    const sessions = await prisma.authSession.findMany();

    expect(sessions).toHaveLength(1);
    expect(sessions[0].tokenHash).toBe(
      createHash('sha256').update(token).digest('hex'),
    );
    expect(sessions[0].tokenHash).not.toBe(token);
    expect(sessions[0].expiresAt.getTime()).toBeGreaterThan(Date.now());
  });

  it('rejects duplicate emails regardless of case and surrounding whitespace', async () => {
    await register().expect(201);
    await register({
      ...account,
      email: '  TARIK@EXAMPLE.COM ',
    }).expect(409);

    expect(await prisma.user.count()).toBe(1);
  });

  it('handles simultaneous registrations for the same email without a server error', async () => {
    const responses = await Promise.all([register(), register()]);

    expect(
      responses
        .map((response) => response.status)
        .sort((left, right) => left - right),
    ).toEqual([201, 409]);
    expect(await prisma.user.count()).toBe(1);
    expect(await prisma.authSession.count()).toBe(1);
  });

  it.each([
    ['a missing name', { email: account.email, password: account.password }],
    ['a short name', { ...account, name: 'A' }],
    ['a long name', { ...account, name: 'A'.repeat(101) }],
    ['an invalid email', { ...account, email: 'invalid-email' }],
    ['a non-string email', { ...account, email: 42 }],
    ['a short password', { ...account, password: 'a'.repeat(7) }],
    ['a long password', { ...account, password: 'a'.repeat(129) }],
    ['a non-string password', { ...account, password: 123456789012345 }],
    ['an unknown property', { ...account, isActive: true }],
  ] as const)('rejects a registration with %s', async (_label, body) => {
    await register(body).expect(400);

    expect(await prisma.user.count()).toBe(0);
    expect(await prisma.authSession.count()).toBe(0);
  });

  it('does not allow public registration to select the ADMIN role', async () => {
    await register({ ...account, role: 'ADMIN' }).expect(400);

    expect(await prisma.user.count()).toBe(0);
  });

  it('does not promote an existing customer when provisioning an admin', async () => {
    await register().expect(201);

    await expect(auth.createAdmin(account)).rejects.toMatchObject({
      status: 409,
    });

    const customer = await prisma.user.findUniqueOrThrow({
      where: { email: account.email },
    });

    expect(customer.role).toBe('CUSTOMER');
    expect(await prisma.user.count()).toBe(1);
  });

  it('returns the current customer and invalidates the session on logout', async () => {
    const registration = await register().expect(201);
    const cookie = cookieHeader(registration);

    await request(app.getHttpServer())
      .get('/auth/me')
      .set('Cookie', cookie)
      .expect(200)
      .expect(registration.body);

    const logout = await request(app.getHttpServer())
      .post('/auth/logout')
      .set('Origin', origin)
      .set('Cookie', cookie)
      .expect(204);

    expect(getSessionCookie(logout)).toMatch(/^sepetim_session=;/);
    expect(await prisma.authSession.count()).toBe(0);

    await request(app.getHttpServer())
      .get('/auth/me')
      .set('Cookie', cookie)
      .expect(401);

    await request(app.getHttpServer())
      .post('/auth/logout')
      .set('Origin', origin)
      .set('Cookie', cookie)
      .expect(204);
  });

  it.each(['/auth/me', '/AUTH/me', '/admin/me', '/ADMIN/me'])(
    'prevents caching of unauthenticated account responses at %s',
    async (path) => {
      await request(app.getHttpServer())
        .get(path)
        .expect(401)
        .expect('Cache-Control', 'no-store');
    },
  );

  it('allows logout when no session is present', async () => {
    await request(app.getHttpServer())
      .post('/auth/logout')
      .set('Origin', origin)
      .expect(204);
  });

  it('logs in with a normalized email and returns only the public account data', async () => {
    const registration = await register().expect(201);
    const response = await login({
      email: '  TARIK@EXAMPLE.COM ',
      password: account.password,
    }).expect(200);

    expect(response.body).toEqual(registration.body);

    await request(app.getHttpServer())
      .get('/auth/me')
      .set('Cookie', cookieHeader(response))
      .expect(200)
      .expect(registration.body);
  });

  it('replaces the old browser session when logging in again', async () => {
    const registration = await register().expect(201);
    const oldCookie = cookieHeader(registration);
    const response = await login({
      email: account.email,
      password: account.password,
    })
      .set('Cookie', oldCookie)
      .expect(200);
    const newCookie = cookieHeader(response);

    expect(newCookie).not.toBe(oldCookie);
    expect(await prisma.authSession.count()).toBe(1);

    await request(app.getHttpServer())
      .get('/auth/me')
      .set('Cookie', oldCookie)
      .expect(401);

    await request(app.getHttpServer())
      .get('/auth/me')
      .set('Cookie', newCookie)
      .expect(200)
      .expect(registration.body);
  });

  it('uses the same error for a wrong password and an unknown email', async () => {
    await register().expect(201);

    const wrongPassword = await login({
      email: account.email,
      password: 'Yanlış ama uzun bir parola!',
    }).expect(401);
    const unknownEmail = await login({
      email: 'unknown@example.com',
      password: account.password,
    }).expect(401);

    expect(wrongPassword.body).toEqual(unknownEmail.body);
  });

  it.each([
    ['missing credentials', {}],
    ['a non-string password', { email: account.email, password: 12 }],
    ['a long password', { email: account.email, password: 'a'.repeat(129) }],
    ['an unknown property', { ...account, role: 'ADMIN' }],
  ] as const)('rejects login with %s', async (_label, body) => {
    await login(body).expect(400);
  });

  it('rejects missing, unknown, and malformed session cookies', async () => {
    await request(app.getHttpServer()).get('/auth/me').expect(401);

    await request(app.getHttpServer())
      .get('/auth/me')
      .set('Cookie', `${cookieName}=${'a'.repeat(43)}`)
      .expect(401);

    await request(app.getHttpServer())
      .get('/auth/me')
      .set('Cookie', `${cookieName}=invalid-token`)
      .expect(401);
  });

  it('rejects an expired session', async () => {
    const registration = await register().expect(201);

    await prisma.authSession.updateMany({
      data: { expiresAt: new Date(Date.now() - 1_000) },
    });

    await request(app.getHttpServer())
      .get('/auth/me')
      .set('Cookie', cookieHeader(registration))
      .expect(401);
  });

  it('rejects existing sessions and new logins after an account is disabled', async () => {
    const registration = await register().expect(201);

    await prisma.user.update({
      where: { email: account.email },
      data: { isActive: false },
    });

    await request(app.getHttpServer())
      .get('/auth/me')
      .set('Cookie', cookieHeader(registration))
      .expect(401);

    await login({
      email: account.email,
      password: account.password,
    }).expect(401);
  });

  it('requires authentication and the ADMIN role for the admin endpoint', async () => {
    await request(app.getHttpServer()).get('/admin/me').expect(401);

    const registration = await register().expect(201);

    await request(app.getHttpServer())
      .get('/admin/me')
      .set('Cookie', cookieHeader(registration))
      .expect(403);
  });

  it('allows a provisioned admin and checks the current database role', async () => {
    const adminAccount = { ...account, email: 'admin@example.com' };
    await auth.createAdmin(adminAccount);

    const admin = await prisma.user.findUniqueOrThrow({
      where: { email: adminAccount.email },
    });
    const response = await login({
      email: adminAccount.email,
      password: adminAccount.password,
    }).expect(200);
    const cookie = cookieHeader(response);

    expect(response.body).toEqual({
      id: admin.id,
      name: adminAccount.name,
      email: adminAccount.email,
      role: 'ADMIN',
    });

    await request(app.getHttpServer())
      .get('/admin/me')
      .set('Cookie', cookie)
      .expect(200)
      .expect(response.body);

    await prisma.user.update({
      where: { id: admin.id },
      data: { role: 'CUSTOMER' },
    });

    await request(app.getHttpServer())
      .get('/admin/me')
      .set('Cookie', cookie)
      .expect(403);
  });

  it.each(['/auth/register', '/auth/login', '/auth/logout'])(
    'rejects cross-site POST requests to %s',
    async (path) => {
      await request(app.getHttpServer())
        .post(path)
        .set('Origin', 'https://evil.example')
        .set('Sec-Fetch-Site', 'cross-site')
        .send(account)
        .expect(403);

      expect(await prisma.user.count()).toBe(0);
      expect(await prisma.authSession.count()).toBe(0);
    },
  );

  it('limits repeated login attempts for the same account', async () => {
    const credentials = {
      email: 'unknown@example.com',
      password: account.password,
    };

    for (let attempt = 0; attempt < 5; attempt += 1) {
      await login(credentials).expect(401);
    }

    await login(credentials).expect(429);
    expect(await prisma.authSession.count()).toBe(0);
  });

  afterEach(async () => {
    try {
      if (prisma) {
        await prisma.authSession.deleteMany();
        await prisma.user.deleteMany();
      }
    } finally {
      await app?.close();
    }
  });
});
