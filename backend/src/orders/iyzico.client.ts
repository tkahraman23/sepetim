import { BadGatewayException, Injectable } from '@nestjs/common';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { readIyzicoConfig, readIyzicoCredentials } from './iyzico.config.js';
import type { IyzicoConfig } from './iyzico.config.js';

export type IyzicoInitializeResult = {
  token: string;
  paymentPageUrl: string;
  tokenExpireTime: number;
  conversationId: string;
};

export type IyzicoRetrieveResult = {
  token: string;
  conversationId: string;
  basketId: string;
  paymentId: string;
  price: string;
  paidPrice: string;
  currency: string;
  paymentStatus: string;
  fraudStatus: number;
};

const apiBase = 'https://sandbox-api.iyzipay.com';
const initializePath = '/payment/iyzipos/checkoutform/initialize/auth/ecom';
const retrievePath = '/payment/iyzipos/checkoutform/auth/ecom/detail';
const reportingPath = '/v2/reporting/payment/details';
const maxResponseBytes = 1024 * 1024;
const unavailableMessage =
  'iyzico Sandbox yanıtı doğrulanamadı. Aynı işlemin sonucunu daha sonra kontrol et.';

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function text(value: unknown, maxLength = 512): string {
  if (
    typeof value !== 'string' ||
    value.length === 0 ||
    value.length > maxLength
  )
    throw new Error('Invalid response field');
  for (const character of value) {
    const code = character.charCodeAt(0);
    if (code <= 32 || code === 127) throw new Error('Invalid response field');
  }
  return value;
}

// Preserve cents exactly; trimming additional fractional zeroes does not round.
function money(value: unknown): { fixed: string; signature: string } {
  if (typeof value !== 'string' && typeof value !== 'number')
    throw new Error('Invalid amount');
  if (typeof value === 'number' && (!Number.isFinite(value) || value < 0))
    throw new Error('Invalid amount');
  const raw = String(value);
  if (raw.length > 64 || !/^(?:0|[1-9]\d*)(?:\.\d+)?$/u.test(raw))
    throw new Error('Invalid amount');
  const [whole, fraction = ''] = raw.split('.');
  const trimmed = fraction.replace(/0+$/u, '');
  if (whole.length > 22 || trimmed.length > 2)
    throw new Error('Invalid amount');
  const cents = BigInt(whole) * 100n + BigInt(trimmed.padEnd(2, '0'));
  if (typeof value === 'number' && cents > BigInt(Number.MAX_SAFE_INTEGER))
    throw new Error('Unsafe numeric amount');
  return {
    fixed: whole + '.' + trimmed.padEnd(2, '0'),
    signature: trimmed ? whole + '.' + trimmed : whole,
  };
}

function verifySignature(
  value: unknown,
  fields: string[],
  secretKey: string,
): void {
  if (typeof value !== 'string' || !/^[0-9a-f]{64}$/iu.test(value))
    throw new Error('Missing response signature');
  const expected = createHmac('sha256', secretKey)
    .update(fields.join(':'), 'utf8')
    .digest();
  const actual = Buffer.from(value, 'hex');
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected))
    throw new Error('Unverified response');
}

function hostedUrl(value: unknown): string {
  const raw = text(value, 2048);
  const url = new URL(raw);
  if (
    url.protocol !== 'https:' ||
    !['https://sandbox-cpp.iyzipay.com', apiBase].includes(url.origin) ||
    url.username ||
    url.password ||
    raw.includes('#')
  )
    throw new Error('Unsafe checkout page');
  return url.href;
}

async function readResponse(response: Response): Promise<unknown> {
  const declaredLength = response.headers.get('content-length');
  if (
    declaredLength !== null &&
    /^\d+$/u.test(declaredLength) &&
    Number(declaredLength) > maxResponseBytes
  )
    throw new Error('Response too large');
  if (!response.body) throw new Error('Empty response');
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxResponseBytes) {
        await reader.cancel();
        throw new Error('Response too large');
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const json = new TextDecoder('utf-8', { fatal: true }).decode(
    Buffer.concat(chunks, size),
  );
  return JSON.parse(json) as unknown;
}

@Injectable()
export class IyzicoClient {
  private async request(
    path: string,
    payload: Record<string, unknown> | undefined,
    config: Pick<IyzicoConfig, 'apiKey' | 'secretKey'>,
    query?: URLSearchParams,
  ): Promise<Record<string, unknown>> {
    const body = payload === undefined ? undefined : JSON.stringify(payload);
    const randomKey = randomBytes(24).toString('hex');
    const signature = createHmac('sha256', config.secretKey)
      .update(randomKey + path + (body ?? ''), 'utf8')
      .digest('hex');
    const authorization = Buffer.from(
      'apiKey:' +
        config.apiKey +
        '&randomKey:' +
        randomKey +
        '&signature:' +
        signature,
      'utf8',
    ).toString('base64');
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10_000);
    try {
      const url = apiBase + path + (query ? '?' + query.toString() : '');
      const response = await fetch(url, {
        method: body === undefined ? 'GET' : 'POST',
        headers: {
          Authorization: 'IYZWSv2 ' + authorization,
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'x-iyzi-rnd': randomKey,
        },
        body,
        redirect: 'error',
        signal: controller.signal,
      });
      if (!response.ok) throw new Error('Provider request failed');
      const result = await readResponse(response);
      if (!record(result) || result.status !== 'success')
        throw new Error('Provider response failed');
      return result;
    } finally {
      clearTimeout(timeout);
      controller.abort();
    }
  }

  async initialize(
    payload: Record<string, unknown>,
  ): Promise<IyzicoInitializeResult> {
    const config = readIyzicoConfig();
    try {
      const expectedConversation = text(payload.conversationId);
      const result = await this.request(initializePath, payload, config);
      const token = text(result.token);
      const conversationId = text(result.conversationId);
      if (conversationId !== expectedConversation)
        throw new Error('Conversation mismatch');
      verifySignature(
        result.signature,
        [conversationId, token],
        config.secretKey,
      );
      const paymentPageUrl = hostedUrl(result.paymentPageUrl);
      const tokenExpireTime = result.tokenExpireTime;
      if (
        typeof tokenExpireTime !== 'number' ||
        !Number.isSafeInteger(tokenExpireTime) ||
        tokenExpireTime < 1 ||
        tokenExpireTime > 86_400
      )
        throw new Error('Invalid token expiry');
      return { token, paymentPageUrl, tokenExpireTime, conversationId };
    } catch {
      throw new BadGatewayException(unavailableMessage);
    }
  }

  async isFullyRefunded(expected: {
    paymentId: string;
    conversationId: string;
    amount: string;
    currency: string;
  }): Promise<boolean> {
    const credentials = readIyzicoCredentials();
    try {
      const paymentId = text(expected.paymentId, 100);
      const result = await this.request(
        reportingPath,
        undefined,
        credentials,
        new URLSearchParams({ locale: 'tr', paymentId }),
      );
      if (!Array.isArray(result.payments) || result.payments.length !== 1)
        throw new Error('Expected a single payment');
      const payment: unknown = result.payments[0];
      if (!record(payment)) throw new Error('Invalid report');
      const reportedId = payment.paymentId;
      const id =
        typeof reportedId === 'number' && Number.isSafeInteger(reportedId)
          ? String(reportedId)
          : text(reportedId, 100);
      if (
        id !== paymentId ||
        payment.paymentConversationId !== expected.conversationId ||
        payment.currency !== expected.currency ||
        money(payment.paidPrice).fixed !== money(expected.amount).fixed
      )
        throw new Error('Refund report does not match this order');
      return payment.paymentRefundStatus === 'TOTALLY_REFUNDED';
    } catch {
      throw new BadGatewayException(
        'iyzico Sandbox iade kaydı doğrulanamadı. Daha sonra tekrar kontrol et.',
      );
    }
  }

  async retrieve(
    token: string,
    conversationId: string,
  ): Promise<IyzicoRetrieveResult> {
    const config = readIyzicoCredentials();
    try {
      text(token);
      text(conversationId);
      const result = await this.request(
        retrievePath,
        { locale: 'tr', conversationId, token },
        config,
      );
      const returnedToken = text(result.token);
      const returnedConversation = text(result.conversationId);
      const paymentStatus = text(result.paymentStatus, 64);
      const paymentId = text(result.paymentId);
      const currency = text(result.currency, 3);
      const basketId = text(result.basketId);
      const price = money(result.price);
      const paidPrice = money(result.paidPrice);
      if (returnedToken !== token || returnedConversation !== conversationId)
        throw new Error('Response binding mismatch');
      verifySignature(
        result.signature,
        [
          paymentStatus,
          paymentId,
          currency,
          basketId,
          returnedConversation,
          paidPrice.signature,
          price.signature,
          returnedToken,
        ],
        config.secretKey,
      );
      if (
        typeof result.fraudStatus !== 'number' ||
        ![-1, 0, 1].includes(result.fraudStatus)
      )
        throw new Error('Invalid fraud status');
      return {
        token: returnedToken,
        conversationId: returnedConversation,
        basketId,
        paymentId,
        price: price.fixed,
        paidPrice: paidPrice.fixed,
        currency,
        paymentStatus,
        fraudStatus: result.fraudStatus,
      };
    } catch {
      throw new BadGatewayException(unavailableMessage);
    }
  }
}
