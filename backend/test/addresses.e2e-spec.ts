import { createHash, randomBytes } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { configureApplication } from '../src/configure-app.js';
import { PrismaService } from '../src/prisma/prisma.service.js';

const origin = 'http://localhost:5173';
const addressInput = {
  title: 'Ev',
  recipientName: 'Adres Test Kullanıcısı',
  phone: '05321234567',
  city: 'İstanbul',
  district: 'Kadıköy',
  neighborhood: 'Caferağa',
  addressLine: 'Test Sokak No: 12 Daire: 3',
  postalCode: '34710',
};

type AddressDto = {
  id: number;
  title: string;
  recipientName: string;
  phone: string;
  city: string;
  district: string;
  neighborhood: string;
  addressLine: string;
  postalCode: string | null;
  isSelected: boolean;
};

function dto(response: { body: unknown }): AddressDto {
  return response.body as AddressDto;
}

describe('Delivery addresses (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let userId: number;
  let otherUserId: number;
  let cookie: string;
  let otherCookie: string;

  async function cleanTestData() {
    await prisma.address.deleteMany();
    await prisma.authSession.deleteMany();
    await prisma.user.deleteMany();
  }

  async function session(label: string) {
    const user = await prisma.user.create({
      data: {
        name: `Adres testi ${label}`,
        email: `${label}@addresses-api-test.invalid`,
        passwordHash: 'unused-password-hash-session-fixture',
      },
    });
    const token = randomBytes(32).toString('base64url');
    await prisma.authSession.create({
      data: {
        userId: user.id,
        tokenHash: createHash('sha256').update(token).digest('hex'),
        expiresAt: new Date(Date.now() + 5 * 60_000),
      },
    });
    return { id: user.id, cookie: `sepetim_session=${token}` };
  }

  function write(
    method: 'post' | 'put' | 'patch' | 'delete',
    path: string,
    accountCookie = cookie,
  ) {
    return request(app.getHttpServer())
      [method](path)
      .set('Origin', origin)
      .set('Cookie', accountCookie);
  }

  function create(body: unknown = addressInput, accountCookie = cookie) {
    return write('post', '/addresses', accountCookie)
      .set('Content-Type', 'application/json')
      .send(JSON.stringify(body));
  }

  function replace(id: number | string, body: unknown, accountCookie = cookie) {
    return write('put', `/addresses/${id}`, accountCookie)
      .set('Content-Type', 'application/json')
      .send(JSON.stringify(body));
  }

  async function assertSingleSelected(expectedCount: number) {
    const saved = await prisma.address.findMany({ where: { userId } });
    expect(saved).toHaveLength(expectedCount);
    expect(saved.filter((address) => address.isSelected)).toHaveLength(
      expectedCount === 0 ? 0 : 1,
    );
    return saved;
  }

  beforeEach(async () => {
    if (new URL(process.env.DATABASE_URL ?? '').pathname !== '/sepetim_test') {
      throw new Error('Address tests may only use sepetim_test.');
    }
    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    configureApplication(app);
    await app.init();
    prisma = app.get<PrismaService>(PrismaService);
    await cleanTestData();
    const first = await session('customer-a');
    userId = first.id;
    cookie = first.cookie;
    const second = await session('customer-b');
    otherUserId = second.id;
    otherCookie = second.cookie;
  });

  it('requires a session and prevents caching for every address route', async () => {
    for (const path of ['/addresses', '/addresses/1', '/ADDRESSES']) {
      await request(app.getHttpServer())
        .get(path)
        .expect(401)
        .expect('Cache-Control', 'no-store');
    }
    for (const [method, path] of [
      ['post', '/addresses'],
      ['put', '/addresses/1'],
      ['patch', '/addresses/1/select'],
      ['delete', '/addresses/1'],
    ] as const) {
      await request(app.getHttpServer())
        [method](path)
        .set('Origin', origin)
        .send(method === 'patch' ? {} : addressInput)
        .expect(401)
        .expect('Cache-Control', 'no-store');
    }
    expect(await prisma.address.count()).toBe(0);
  });

  it('returns an empty list for a customer without addresses', async () => {
    await request(app.getHttpServer())
      .get('/addresses')
      .set('Cookie', cookie)
      .expect(200)
      .expect('Cache-Control', 'no-store')
      .expect([]);
  });

  it('normalizes a new address, returns only its public fields, and selects the first one', async () => {
    const response = await create({
      ...addressInput,
      title: '  I\u0307ş  ',
      recipientName: '  Adres Test Kullanıcısı  ',
      phone: '0 (532) 123-45-67',
      city: ' I\u0307stanbul ',
      postalCode: '  ',
      isSelected: false,
    })
      .expect(201)
      .expect('Cache-Control', 'no-store');
    const address = dto(response);
    expect(address).toEqual({
      id: expect.any(Number),
      title: 'İş',
      recipientName: addressInput.recipientName,
      phone: '+905321234567',
      city: 'İstanbul',
      district: addressInput.district,
      neighborhood: addressInput.neighborhood,
      addressLine: addressInput.addressLine,
      postalCode: null,
      isSelected: true,
    });
    const saved = await prisma.address.findUniqueOrThrow({
      where: { id: address.id },
    });
    expect(saved.userId).toBe(userId);
    expect(saved.isSelected).toBe(true);
  });

  it('supports normalized local and international phone numbers and omitted postal codes', async () => {
    const { postalCode: _postalCode, ...withoutPostalCode } = addressInput;
    for (const phone of ['5321234567', '+90 (532) 123 45 67', '02121234567']) {
      const address = dto(
        await create({ ...withoutPostalCode, phone }).expect(201),
      );
      expect(address.phone).toBe(
        phone.startsWith('0212') ? '+902121234567' : '+905321234567',
      );
      expect(address.postalCode).toBeNull();
    }
    await assertSingleSelected(3);
  });

  it('normalizes a valid multiline street address from CRLF to LF and persists it', async () => {
    const address = dto(
      await create({
        ...addressInput,
        addressLine: 'Test Sokak No: 12\r\nKat: 2\r\nDaire: 3',
      }).expect(201),
    );
    const expectedLine = 'Test Sokak No: 12\nKat: 2\nDaire: 3';
    expect(address.addressLine).toBe(expectedLine);
    const saved = await prisma.address.findUniqueOrThrow({
      where: { id: address.id },
    });
    expect(saved.addressLine).toBe(expectedLine);
    await request(app.getHttpServer())
      .get(`/addresses/${address.id}`)
      .set('Cookie', cookie)
      .expect(200)
      .expect(address);
  });

  it('keeps later addresses unselected unless explicitly requested and sorts selection before id', async () => {
    const first = dto(await create().expect(201));
    const second = dto(
      await create({ ...addressInput, title: 'İş' }).expect(201),
    );
    const third = dto(
      await create({ ...addressInput, title: 'Aile', isSelected: true }).expect(
        201,
      ),
    );
    expect(first.isSelected).toBe(true);
    expect(second.isSelected).toBe(false);
    expect(third.isSelected).toBe(true);
    const response = await request(app.getHttpServer())
      .get('/addresses')
      .set('Cookie', cookie)
      .expect(200);
    const addresses = response.body as AddressDto[];
    expect(addresses.map((address) => address.id)).toEqual([
      third.id,
      first.id,
      second.id,
    ]);
    expect(addresses.map((address) => address.isSelected)).toEqual([
      true,
      false,
      false,
    ]);
    await assertSingleSelected(3);
  });

  it('lists and reads only the signed-in account addresses', async () => {
    const first = dto(await create().expect(201));
    const other = dto(
      await create({ ...addressInput, title: 'Diğer ev' }, otherCookie).expect(
        201,
      ),
    );
    for (const [accountCookie, address] of [
      [cookie, first],
      [otherCookie, other],
    ] as const) {
      await request(app.getHttpServer())
        .get('/addresses')
        .set('Cookie', accountCookie)
        .expect(200)
        .expect([address]);
      await request(app.getHttpServer())
        .get(`/addresses/${address.id}`)
        .set('Cookie', accountCookie)
        .expect(200)
        .expect('Cache-Control', 'no-store')
        .expect(address);
    }
    expect(await prisma.address.count({ where: { userId } })).toBe(1);
    expect(await prisma.address.count({ where: { userId: otherUserId } })).toBe(
      1,
    );
  });

  it('returns the same 404 for foreign and missing addresses on read, edit, select, and delete', async () => {
    const own = dto(await create().expect(201));
    const foreign = dto(
      await create(
        { ...addressInput, title: 'Başka kullanıcının evi' },
        otherCookie,
      ).expect(201),
    );
    const before = await prisma.address.findMany({ orderBy: { id: 'asc' } });
    const missingId = 2_147_483_647;
    for (const method of ['get', 'put', 'patch', 'delete'] as const) {
      const suffix = method === 'patch' ? '/select' : '';
      const responses = [];
      for (const id of [foreign.id, missingId]) {
        const pending = request(app.getHttpServer())
          [method](`/addresses/${id}${suffix}`)
          .set('Origin', origin)
          .set('Cookie', cookie);
        if (method === 'put')
          pending.send({
            ...addressInput,
            title: 'Yetkisiz değişiklik',
            isSelected: true,
          });
        if (method === 'patch') pending.send({});
        responses.push(
          await pending.expect(404).expect('Cache-Control', 'no-store'),
        );
      }
      expect(responses[0].body).toEqual(responses[1].body);
    }
    expect(await prisma.address.findMany({ orderBy: { id: 'asc' } })).toEqual(
      before,
    );
    expect(
      (await prisma.address.findUniqueOrThrow({ where: { id: own.id } }))
        .isSelected,
    ).toBe(true);
  });

  it('replaces complete address fields while preserving the selected address by default or with false', async () => {
    const first = dto(await create().expect(201));
    const second = dto(
      await create({ ...addressInput, title: 'İş' }).expect(201),
    );
    for (const selection of [{}, { isSelected: false }]) {
      const updated = dto(
        await replace(first.id, {
          ...addressInput,
          ...selection,
          title: 'Yeni ev',
          addressLine: 'Yeni Test Sokak No: 33 Daire: 5',
          phone: '05551234567',
          postalCode: null,
        })
          .expect(200)
          .expect('Cache-Control', 'no-store'),
      );
      expect(updated.isSelected).toBe(true);
      expect(updated.title).toBe('Yeni ev');
      expect(updated.phone).toBe('+905551234567');
      expect(updated.postalCode).toBeNull();
      expect(
        (await prisma.address.findUniqueOrThrow({ where: { id: second.id } }))
          .isSelected,
      ).toBe(false);
    }
  });

  it('selects an address during a complete update and keeps exactly one selection', async () => {
    const first = dto(await create().expect(201));
    const second = dto(
      await create({ ...addressInput, title: 'İş' }).expect(201),
    );
    const updated = dto(
      await replace(second.id, {
        ...addressInput,
        title: 'Yeni iş',
        isSelected: true,
      }).expect(200),
    );
    expect(updated.isSelected).toBe(true);
    expect(
      (await prisma.address.findUniqueOrThrow({ where: { id: first.id } }))
        .isSelected,
    ).toBe(false);
    await assertSingleSelected(2);
  });

  it('rejects partial updates without changing fields or the current selection', async () => {
    const first = dto(await create().expect(201));
    const second = dto(
      await create({ ...addressInput, title: 'İş' }).expect(201),
    );
    const before = await prisma.address.findMany({ orderBy: { id: 'asc' } });
    await replace(second.id, { title: 'Eksik adres', isSelected: true }).expect(
      400,
    );
    await replace(first.id, {
      ...addressInput,
      addressLine: 'kısa',
      isSelected: true,
    }).expect(400);
    expect(await prisma.address.findMany({ orderBy: { id: 'asc' } })).toEqual(
      before,
    );
  });

  it('selects an existing address with an empty body and accepts repeated selection', async () => {
    const first = dto(await create().expect(201));
    const second = dto(
      await create({ ...addressInput, title: 'İş' }).expect(201),
    );
    const selected = dto(
      await write('patch', `/addresses/${second.id}/select`)
        .expect(200)
        .expect('Cache-Control', 'no-store'),
    );
    expect(selected.isSelected).toBe(true);
    await write('patch', `/addresses/${second.id}/select`)
      .send({})
      .expect(200)
      .expect(selected);
    await write('patch', `/addresses/${first.id}/select`)
      .send({ isSelected: false })
      .expect(400);
    const saved = await assertSingleSelected(2);
    expect(saved.find((address) => address.isSelected)?.id).toBe(second.id);
  });

  it('deletes a selected address, selects the oldest remaining one, and handles the last deletion', async () => {
    const first = dto(await create().expect(201));
    const second = dto(
      await create({ ...addressInput, title: 'İş' }).expect(201),
    );
    const third = dto(
      await create({ ...addressInput, title: 'Aile', isSelected: true }).expect(
        201,
      ),
    );
    await write('delete', `/addresses/${third.id}`)
      .expect(204)
      .expect('Cache-Control', 'no-store');
    expect(
      (await prisma.address.findUniqueOrThrow({ where: { id: first.id } }))
        .isSelected,
    ).toBe(true);
    await write('delete', `/addresses/${second.id}`).expect(204);
    await assertSingleSelected(1);
    await write('delete', `/addresses/${first.id}`).expect(204);
    await assertSingleSelected(0);
    await request(app.getHttpServer())
      .get('/addresses')
      .set('Cookie', cookie)
      .expect(200)
      .expect([]);
  });

  it('validates every field and rejects unknown owner or role properties', async () => {
    const invalid: unknown[] = [
      {},
      null,
      [],
      { ...addressInput, title: 'Ev\nBaşlık' },
      { ...addressInput, title: 'A' },
      { ...addressInput, title: 'A'.repeat(41) },
      { ...addressInput, recipientName: 'Test\u0000Kullanıcı' },
      { ...addressInput, recipientName: 'A' },
      { ...addressInput, recipientName: 'A'.repeat(101) },
      { ...addressInput, city: 'A' },
      { ...addressInput, city: 'A'.repeat(81) },
      { ...addressInput, district: 'A' },
      { ...addressInput, district: 'A'.repeat(81) },
      { ...addressInput, neighborhood: 'A' },
      { ...addressInput, neighborhood: 'A'.repeat(101) },
      { ...addressInput, addressLine: 'Test Sokak\u0000No: 1' },
      { ...addressInput, addressLine: 'kısa' },
      { ...addressInput, addressLine: 'A'.repeat(501) },
      { ...addressInput, addressLine: 1234567890 },
      { ...addressInput, phone: '0532abc4567' },
      { ...addressInput, phone: '05321234567 ext 1' },
      { ...addressInput, phone: '+9053212345678' },
      { ...addressInput, phone: '00000000000' },
      { ...addressInput, phone: 5321234567 },
      { ...addressInput, postalCode: '1234' },
      { ...addressInput, postalCode: '123456' },
      { ...addressInput, postalCode: '12a45' },
      { ...addressInput, postalCode: 34710 },
      { ...addressInput, isSelected: 'true' },
      { ...addressInput, userId: otherUserId },
      { ...addressInput, role: 'ADMIN' },
    ];
    for (const body of invalid) await create(body).expect(400);
    expect(await prisma.address.count()).toBe(0);
  });

  it('rejects invalid ids and does not change existing data', async () => {
    await create().expect(201);
    const before = await prisma.address.findMany({ where: { userId } });
    for (const id of ['0', '-1', 'abc', '01', '1.5', '2147483648']) {
      for (const method of ['get', 'put', 'patch', 'delete'] as const) {
        const pending = request(app.getHttpServer())
          [method](`/addresses/${id}${method === 'patch' ? '/select' : ''}`)
          .set('Origin', origin)
          .set('Cookie', cookie);
        if (method === 'put') pending.send(addressInput);
        if (method === 'patch') pending.send({});
        await pending.expect(400);
      }
    }
    expect(await prisma.address.findMany({ where: { userId } })).toEqual(
      before,
    );
  });

  it('blocks cross-site address creation, changes, selection, and deletion', async () => {
    const existing = dto(await create().expect(201));
    const before = await prisma.address.findMany({ where: { userId } });
    for (const [method, path] of [
      ['post', '/addresses'],
      ['put', `/addresses/${existing.id}`],
      ['patch', `/addresses/${existing.id}/select`],
      ['delete', `/addresses/${existing.id}`],
    ] as const) {
      await request(app.getHttpServer())
        [method](path)
        .set('Cookie', cookie)
        .set('Origin', 'https://evil.example')
        .set('Sec-Fetch-Site', 'cross-site')
        .send(method === 'patch' ? {} : addressInput)
        .expect(403);
    }
    expect(await prisma.address.findMany({ where: { userId } })).toEqual(
      before,
    );
  });

  it('allows only twenty addresses per user even when the final two requests race', async () => {
    for (let index = 0; index < 19; index += 1) {
      await create({ ...addressInput, title: `Adres ${index + 1}` }).expect(
        201,
      );
    }
    const responses = await Promise.all([
      create({ ...addressInput, title: 'Yirminci adres A' }),
      create({ ...addressInput, title: 'Yirminci adres B' }),
    ]);
    expect(
      responses
        .map((response) => response.status)
        .sort((left, right) => left - right),
    ).toEqual([201, 409]);
    await assertSingleSelected(20);
    await create({ ...addressInput, title: 'Yirmi birinci adres' }).expect(409);
    await create(
      { ...addressInput, title: 'Diğer müşterinin adresi' },
      otherCookie,
    ).expect(201);
    expect(await prisma.address.count({ where: { userId: otherUserId } })).toBe(
      1,
    );
  });

  it('serializes simultaneous first address creation and keeps exactly one selected', async () => {
    const responses = await Promise.all([
      create({ ...addressInput, title: 'İlk adres A' }),
      create({ ...addressInput, title: 'İlk adres B' }),
    ]);
    expect(responses.map((response) => response.status)).toEqual([201, 201]);
    await assertSingleSelected(2);
  });

  it('serializes simultaneous selections without duplicate selection or server errors', async () => {
    const addresses = [];
    for (const title of ['Ev', 'İş', 'Aile'])
      addresses.push(dto(await create({ ...addressInput, title }).expect(201)));
    const responses = await Promise.all(
      addresses.map((address) =>
        write('patch', `/addresses/${address.id}/select`).send({}),
      ),
    );
    expect(responses.map((response) => response.status)).toEqual([
      200, 200, 200,
    ]);
    await assertSingleSelected(3);
  });

  it('keeps one selected address when deleting the current selection races another selection', async () => {
    const first = dto(await create().expect(201));
    const second = dto(
      await create({ ...addressInput, title: 'İş' }).expect(201),
    );
    const third = dto(
      await create({ ...addressInput, title: 'Aile' }).expect(201),
    );
    const [deletion, selection] = await Promise.all([
      write('delete', `/addresses/${first.id}`),
      write('patch', `/addresses/${third.id}/select`).send({}),
    ]);
    expect(deletion.status).toBe(204);
    expect(selection.status).toBe(200);
    const saved = await assertSingleSelected(2);
    expect(
      saved.map((address) => address.id).sort((left, right) => left - right),
    ).toEqual([second.id, third.id]);
    expect(saved.find((address) => address.isSelected)?.id).toBe(third.id);
  });

  it('enforces one selected address per user directly in the database', async () => {
    const selected = dto(await create().expect(201));
    await expect(
      prisma.address.create({
        data: {
          ...addressInput,
          phone: '+905321234567',
          userId,
          isSelected: true,
        },
      }),
    ).rejects.toThrow();
    const saved = await assertSingleSelected(1);
    expect(saved[0].id).toBe(selected.id);
    await create(addressInput, otherCookie).expect(201);
    expect(
      await prisma.address.count({
        where: { userId: otherUserId, isSelected: true },
      }),
    ).toBe(1);
  });

  it('removes a deleted user addresses through the foreign key without touching another user', async () => {
    await create().expect(201);
    const other = dto(await create(addressInput, otherCookie).expect(201));
    await prisma.user.delete({ where: { id: userId } });
    expect(await prisma.address.count({ where: { userId } })).toBe(0);
    expect(
      await prisma.address.findUnique({ where: { id: other.id } }),
    ).not.toBeNull();
    await request(app.getHttpServer())
      .get('/addresses')
      .set('Cookie', cookie)
      .expect(401);
  });

  afterEach(async () => {
    try {
      if (prisma) await cleanTestData();
    } finally {
      await app?.close();
    }
  });
});
