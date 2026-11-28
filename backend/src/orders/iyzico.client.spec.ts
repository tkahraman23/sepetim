import {
  BadGatewayException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { createHmac } from 'node:crypto';
import { IyzicoClient } from './iyzico.client.js';

const apiKey = 'sandbox-unit-api';
const secretKey = 'sandbox-unit-secret';
const token = 'unit-checkout-token';
const conversationId = 'unit-conversation';
const basketId = 'unit-order';
const fetchMock = vi.fn<typeof fetch>();

function signature(fields: string[]): string {
  return createHmac('sha256', secretKey).update(fields.join(':')).digest('hex');
}

function initializeResponse(patch: Record<string, unknown> = {}) {
  const data = {
    status: 'success',
    token,
    conversationId,
    tokenExpireTime: 1800,
    paymentPageUrl: 'https://sandbox-cpp.iyzipay.com/?token=' + token,
    ...patch,
  };
  return {
    ...data,
    signature: signature([String(data.conversationId), String(data.token)]),
  };
}

function retrieveResponse(patch: Record<string, unknown> = {}) {
  const data = {
    status: 'success',
    token,
    conversationId,
    basketId,
    paymentId: '12345',
    price: '10.50',
    paidPrice: 10.5,
    currency: 'TRY',
    paymentStatus: 'SUCCESS',
    fraudStatus: 1,
    ...patch,
  };
  function amount(value: unknown): string {
    return String(value)
      .replace(/(\.\d*?)0+$/u, '$1')
      .replace(/\.$/u, '');
  }
  return {
    ...data,
    signature: signature([
      String(data.paymentStatus),
      String(data.paymentId),
      String(data.currency),
      String(data.basketId),
      String(data.conversationId),
      amount(data.paidPrice),
      amount(data.price),
      String(data.token),
    ]),
  };
}

function respond(body: unknown, headers: HeadersInit = {}) {
  const responseHeaders = new Headers(headers);
  responseHeaders.set('Content-Type', 'application/json');
  fetchMock.mockResolvedValue(
    new Response(JSON.stringify(body), {
      status: 200,
      headers: responseHeaders,
    }),
  );
}

beforeEach(() => {
  vi.stubEnv('NODE_ENV', 'test');
  vi.stubEnv('IYZICO_SANDBOX_API_KEY', apiKey);
  vi.stubEnv('IYZICO_SANDBOX_SECRET_KEY', secretKey);
  vi.stubEnv('IYZICO_SANDBOX_CALLBACK_BASE_URL', 'https://backend.example.com');
  vi.stubEnv('APP_ORIGIN', 'http://localhost:5173');
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

it('signs the exact UTF-8 JSON body and path, and connects only to Sandbox without redirects', async () => {
  respond(initializeResponse());
  const payload = { conversationId, buyer: { name: 'Tarık' }, price: '10.50' };
  const result = await new IyzicoClient().initialize(payload);
  expect(result.token).toBe(token);
  const [url, request] = fetchMock.mock.calls[0];
  const path = '/payment/iyzipos/checkoutform/initialize/auth/ecom';
  expect(url).toBe('https://sandbox-api.iyzipay.com' + path);
  expect(request?.body).toBe(JSON.stringify(payload));
  expect(request?.method).toBe('POST');
  expect(request?.redirect).toBe('error');
  const headers = new Headers(request?.headers);
  const random = headers.get('x-iyzi-rnd') ?? '';
  expect(random).toMatch(/^[0-9a-f]{48}$/u);
  const expected = createHmac('sha256', secretKey)
    .update(random + path + JSON.stringify(payload))
    .digest('hex');
  const authorization = headers.get('authorization') ?? '';
  expect(authorization).toMatch(/^IYZWSv2 /u);
  expect(Buffer.from(authorization.slice(8), 'base64').toString('utf8')).toBe(
    'apiKey:' + apiKey + '&randomKey:' + random + '&signature:' + expected,
  );
});

it('retrieves a signed result bound to token and conversation with exact normalized amounts', async () => {
  respond(retrieveResponse());
  const result = await new IyzicoClient().retrieve(token, conversationId);
  expect(result).toEqual({
    token,
    conversationId,
    basketId,
    paymentId: '12345',
    price: '10.50',
    paidPrice: '10.50',
    currency: 'TRY',
    paymentStatus: 'SUCCESS',
    fraudStatus: 1,
  });
  expect(fetchMock.mock.calls[0][0]).toBe(
    'https://sandbox-api.iyzipay.com/payment/iyzipos/checkoutform/auth/ecom/detail',
  );
  const sentBody = fetchMock.mock.calls[0][1]?.body;
  if (typeof sentBody !== 'string') throw new Error('JSON body required');
  expect(JSON.parse(sentBody)).toEqual({
    locale: 'tr',
    token,
    conversationId,
  });
});

it('returns a signed complete payment failure while leaving unsigned API errors ambiguous', async () => {
  respond(retrieveResponse({ paymentStatus: 'FAILURE', fraudStatus: -1 }));
  expect(
    (await new IyzicoClient().retrieve(token, conversationId)).paymentStatus,
  ).toBe('FAILURE');
  respond({
    status: 'failure',
    errorCode: '10051',
    errorMessage: 'Provider-sensitive details',
  });
  await expect(
    new IyzicoClient().retrieve(token, conversationId),
  ).rejects.toThrow(BadGatewayException);
});

it.each([
  { signature: undefined },
  { signature: '0'.repeat(64) },
  { signature: 'not-a-hex-signature' },
])('rejects missing or forged initialization signatures: %j', async (patch) => {
  respond({ ...initializeResponse(), ...patch });
  await expect(
    new IyzicoClient().initialize({ conversationId }),
  ).rejects.toThrow(BadGatewayException);
});

it.each([
  'https://sandbox-cpp.iyzipay.com.evil.example/?token=token',
  'https://api.iyzipay.com/checkoutform',
  'http://sandbox-cpp.iyzipay.com',
  'https://user:password@sandbox-cpp.iyzipay.com',
  'https://sandbox-cpp.iyzipay.com/#token',
  'https://sandbox-cpp.iyzipay.com:8443',
])('rejects an unsafe hosted checkout URL: %s', async (paymentPageUrl) => {
  respond(initializeResponse({ paymentPageUrl }));
  await expect(
    new IyzicoClient().initialize({ conversationId }),
  ).rejects.toThrow(BadGatewayException);
});

it('accepts the documented alternate Sandbox API checkout origin', async () => {
  respond(
    initializeResponse({
      paymentPageUrl: 'https://sandbox-api.iyzipay.com/checkoutform/test',
    }),
  );
  expect(
    (await new IyzicoClient().initialize({ conversationId })).paymentPageUrl,
  ).toBe('https://sandbox-api.iyzipay.com/checkoutform/test');
});

it('rejects signed responses bound to a different request', async () => {
  respond(initializeResponse({ conversationId: 'another-conversation' }));
  await expect(
    new IyzicoClient().initialize({ conversationId }),
  ).rejects.toThrow(BadGatewayException);
  respond(retrieveResponse({ token: 'another-token' }));
  await expect(
    new IyzicoClient().retrieve(token, conversationId),
  ).rejects.toThrow(BadGatewayException);
  respond(retrieveResponse({ conversationId: 'another-conversation' }));
  await expect(
    new IyzicoClient().retrieve(token, conversationId),
  ).rejects.toThrow(BadGatewayException);
});

it('rejects a changed signed amount even when the response otherwise looks valid', async () => {
  respond({ ...retrieveResponse(), paidPrice: '99.00' });
  await expect(
    new IyzicoClient().retrieve(token, conversationId),
  ).rejects.toThrow(BadGatewayException);
});

it.each(['1e2', '10.501', '-1.00', 'NaN', Number.MAX_SAFE_INTEGER, 0.0000001])(
  'rejects an unsafe or non-cent amount without rounding: %s',
  async (price) => {
    respond(retrieveResponse({ price }));
    await expect(
      new IyzicoClient().retrieve(token, conversationId),
    ).rejects.toThrow(BadGatewayException);
  },
);

it('preserves ordinary numeric cents and trims only trailing zeroes for signatures', async () => {
  respond(retrieveResponse({ price: 0.29, paidPrice: '0.290000' }));
  const result = await new IyzicoClient().retrieve(token, conversationId);
  expect(result.price).toBe('0.29');
  expect(result.paidPrice).toBe('0.29');
  respond(retrieveResponse({ price: '10.0000', paidPrice: 10 }));
  expect((await new IyzicoClient().retrieve(token, conversationId)).price).toBe(
    '10.00',
  );
});

it.each([undefined, 0, -1, 1.5, 100_000])(
  'rejects an invalid token lifetime: %s',
  async (tokenExpireTime) => {
    respond(initializeResponse({ tokenExpireTime }));
    await expect(
      new IyzicoClient().initialize({ conversationId }),
    ).rejects.toThrow(BadGatewayException);
  },
);

it.each([undefined, 2, '1'])(
  'rejects a malformed fraud status: %s',
  async (fraudStatus) => {
    respond(retrieveResponse({ fraudStatus }));
    await expect(
      new IyzicoClient().retrieve(token, conversationId),
    ).rejects.toThrow(BadGatewayException);
  },
);

it('rejects both declared and streamed response sizes above one MiB', async () => {
  respond(retrieveResponse(), { 'content-length': String(1024 * 1024 + 1) });
  await expect(
    new IyzicoClient().retrieve(token, conversationId),
  ).rejects.toThrow(BadGatewayException);
  fetchMock.mockResolvedValue(
    new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(new Uint8Array(1024 * 1024 + 1));
          controller.close();
        },
      }),
    ),
  );
  await expect(
    new IyzicoClient().retrieve(token, conversationId),
  ).rejects.toThrow(BadGatewayException);
});

it('returns a generic error for malformed JSON, HTTP failure, and network errors', async () => {
  fetchMock.mockResolvedValue(new Response('{not-json', { status: 200 }));
  await expect(
    new IyzicoClient().retrieve(token, conversationId),
  ).rejects.toThrow(BadGatewayException);
  fetchMock.mockResolvedValue(
    new Response('secret provider error', { status: 500 }),
  );
  await expect(
    new IyzicoClient().retrieve(token, conversationId),
  ).rejects.toThrow(BadGatewayException);
  fetchMock.mockRejectedValue(new Error('apiKey and provider raw details'));
  await expect(
    new IyzicoClient().retrieve(token, conversationId),
  ).rejects.toThrow(
    'iyzico Sandbox yanıtı doğrulanamadı. Aynı işlemin sonucunu daha sonra kontrol et.',
  );
});

it('aborts provider calls after ten seconds', async () => {
  vi.useFakeTimers();
  fetchMock.mockImplementation(
    (_input, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener(
          'abort',
          () => reject(new Error('timeout')),
          { once: true },
        );
      }),
  );
  const result = new IyzicoClient().retrieve(token, conversationId);
  const assertion = expect(result).rejects.toThrow(BadGatewayException);
  await vi.advanceTimersByTimeAsync(10_000);
  await assertion;
  expect(fetchMock.mock.calls[0][1]?.signal?.aborted).toBe(true);
});

it('does not contact the provider when configuration is unavailable', async () => {
  vi.stubEnv('IYZICO_SANDBOX_SECRET_KEY', undefined);
  await expect(
    new IyzicoClient().retrieve(token, conversationId),
  ).rejects.toThrow(ServiceUnavailableException);
  expect(fetchMock).not.toHaveBeenCalled();
});

const expectedRefund = {
  paymentId: '12345',
  conversationId,
  amount: '10.50',
  currency: 'TRY',
};

function reportPayment(overrides: Record<string, unknown> = {}) {
  return {
    paymentId: 12345,
    paymentConversationId: conversationId,
    paidPrice: 10.5,
    currency: 'TRY',
    paymentRefundStatus: 'TOTALLY_REFUNDED',
    ...overrides,
  };
}

it('checks the Sandbox report using a signed GET and verifies a full refund', async () => {
  respond({ status: 'success', payments: [reportPayment()] });
  expect(await new IyzicoClient().isFullyRefunded(expectedRefund)).toBe(true);
  const [url, init] = fetchMock.mock.calls[0];
  const path = '/v2/reporting/payment/details';
  expect(url).toBe(
    'https://sandbox-api.iyzipay.com' + path + '?locale=tr&paymentId=12345',
  );
  expect(init).toMatchObject({ method: 'GET', redirect: 'error' });
  expect(init?.body).toBeUndefined();
  const headers = new Headers(init?.headers);
  const random = headers.get('x-iyzi-rnd') ?? '';
  const digest = createHmac('sha256', secretKey)
    .update(random + path)
    .digest('hex');
  const authorization =
    'apiKey:' + apiKey + '&randomKey:' + random + '&signature:' + digest;
  expect(headers.get('Authorization')).toBe(
    'IYZWSv2 ' + Buffer.from(authorization).toString('base64'),
  );
});

it('keeps a partial refund unconfirmed', async () => {
  respond({
    status: 'success',
    payments: [reportPayment({ paymentRefundStatus: 'PARTIALLY_REFUNDED' })],
  });
  expect(await new IyzicoClient().isFullyRefunded(expectedRefund)).toBe(false);
});

it.each([
  { paymentId: 12346 },
  { paymentConversationId: 'different-checkout' },
  { currency: 'EUR' },
  { paidPrice: 10.51 },
])('rejects a mismatched refund report field %j', async (fields) => {
  respond({ status: 'success', payments: [reportPayment(fields)] });
  await expect(
    new IyzicoClient().isFullyRefunded(expectedRefund),
  ).rejects.toBeInstanceOf(BadGatewayException);
});
