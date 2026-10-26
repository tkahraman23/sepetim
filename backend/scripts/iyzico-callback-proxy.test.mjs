import assert from 'node:assert/strict';
import http from 'node:http';
import { test } from 'node:test';
import { createCallbackProxy } from './iyzico-callback-proxy.mjs';

const callback =
  '/payments/iyzico/callback/12345678-1234-4123-8123-123456789abc';
const genericError = 'Callback service unavailable.';

async function listen(server) {
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  assert.equal(typeof address, 'object');
  return address.port;
}

async function close(server) {
  await new Promise((resolve) => {
    server.close(resolve);
    server.closeAllConnections();
  });
}

async function fixture(
  t,
  handler = (_request, response) => response.end('ok'),
) {
  const seen = [];
  const target = http.createServer((request, response) => {
    const chunks = [];
    request.on('data', (chunk) => chunks.push(chunk));
    request.on('end', () => {
      const captured = {
        method: request.method,
        url: request.url,
        headers: request.headers,
        body: Buffer.concat(chunks).toString('utf8'),
      };
      seen.push(captured);
      handler(request, response, captured);
    });
  });
  const targetPort = await listen(target);
  const proxy = createCallbackProxy({ targetPort });
  const port = await listen(proxy);
  t.after(async () => {
    await close(proxy);
    await close(target);
  });
  return { target, proxy, targetPort, port, seen };
}

function send(
  port,
  {
    method = 'POST',
    path = callback,
    headers = { 'Content-Type': 'application/x-www-form-urlencoded' },
    body = 'token=test-token',
    chunks,
  } = {},
) {
  return new Promise((resolve, reject) => {
    const pending = http.request(
      { hostname: '127.0.0.1', port, method, path, headers, agent: false },
      (response) => {
        const received = [];
        response.on('data', (chunk) => received.push(chunk));
        response.on('error', reject);
        response.on('end', () =>
          resolve({
            status: response.statusCode,
            headers: response.headers,
            body: Buffer.concat(received).toString('utf8'),
          }),
        );
      },
    );
    pending.on('error', reject);
    if (chunks) {
      for (const chunk of chunks) pending.write(chunk);
      pending.end();
    } else pending.end(body);
  });
}

function assertPrivate(response) {
  assert.equal(response.headers['cache-control'], 'no-store');
  assert.equal(response.headers['referrer-policy'], 'no-referrer');
  assert.equal(response.headers['x-content-type-options'], 'nosniff');
  assert.equal(response.headers['set-cookie'], undefined);
}

test('forwards only the form callback and allowed security metadata, preserving a 303 redirect', async (t) => {
  const location =
    'http://localhost:5173/?paymentOrderId=12345678-1234-4123-8123-123456789abc';
  const { port, targetPort, seen } = await fixture(t, (_request, response) => {
    response.writeHead(303, {
      Location: location,
      'Set-Cookie': 'private-session=secret',
      'X-Backend-Detail': 'private',
    });
    response.end('Redirecting');
  });
  const result = await send(port, {
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded; charset=utf-8',
      Origin: 'https://sandbox-api.iyzipay.com',
      'Sec-Fetch-Site': 'cross-site',
      Cookie: 'sepetim_session=private',
      Authorization: 'Bearer private',
      'X-Forwarded-For': '198.51.100.1',
      'X-Private-Header': 'private',
      Host: 'untrusted-host.example',
    },
  });
  assert.equal(result.status, 303);
  assert.equal(result.headers.location, location);
  assert.equal(result.body, 'Redirecting');
  assertPrivate(result);
  assert.equal(result.headers['x-backend-detail'], undefined);
  assert.equal(seen.length, 1);
  assert.equal(seen[0].method, 'POST');
  assert.equal(seen[0].url, callback);
  assert.equal(seen[0].body, 'token=test-token');
  assert.equal(
    seen[0].headers['content-type'],
    'application/x-www-form-urlencoded; charset=utf-8',
  );
  assert.equal(seen[0].headers.origin, 'https://sandbox-api.iyzipay.com');
  assert.equal(seen[0].headers['sec-fetch-site'], 'cross-site');
  assert.equal(seen[0].headers.host, `127.0.0.1:${targetPort}`);
  for (const header of [
    'cookie',
    'authorization',
    'x-forwarded-for',
    'x-private-header',
  ])
    assert.equal(seen[0].headers[header], undefined);
});

test('accepts a JSON callback without forwarding unrelated request headers', async (t) => {
  const { port, seen } = await fixture(t, (_request, response) => {
    response.statusCode = 200;
    response.end('callback accepted');
  });
  const body = JSON.stringify({ token: 'test-token' });
  const result = await send(port, {
    headers: { 'Content-Type': 'application/json' },
    body,
  });
  assert.equal(result.status, 200);
  assert.equal(result.body, 'callback accepted');
  assert.equal(seen[0].body, body);
  assert.equal(seen[0].headers['content-type'], 'application/json');
  assert.equal(seen[0].headers.origin, undefined);
  assert.equal(seen[0].headers['sec-fetch-site'], undefined);
});

test('rejects every noncanonical path and method before contacting the backend', async (t) => {
  const { port, seen } = await fixture(t);
  const paths = [
    '/',
    '/auth/login',
    '/admin/products',
    '/orders',
    '/payments/config',
    `${callback}?token=forged`,
    `${callback}/`,
    callback.toUpperCase(),
    '/payments/Iyzico/callback/12345678-1234-4123-8123-123456789abc',
    '/%70ayments/iyzico/callback/12345678-1234-4123-8123-123456789abc',
    '/payments/iyzico/callback/%312345678-1234-4123-8123-123456789abc',
    '/payments/iyzico/callback/12345678-1234-1123-8123-123456789abc',
    '/payments/iyzico/callback/12345678-1234-4123-7123-123456789abc',
    `/${callback}`,
    `http://127.0.0.1:3000${callback}`,
  ];
  for (const path of paths) {
    const result = await send(port, { path });
    assert.equal(result.status, 404, path);
    assertPrivate(result);
  }
  for (const method of ['GET', 'HEAD', 'OPTIONS', 'PUT', 'PATCH', 'DELETE']) {
    const result = await send(port, { method });
    assert.equal(result.status, 404, method);
  }
  assert.equal(seen.length, 0);
});

test('rejects missing and unsupported content types without contacting the backend', async (t) => {
  const { port, seen } = await fixture(t);
  for (const contentType of [
    undefined,
    '',
    'text/plain',
    'application/octet-stream',
    'multipart/form-data; boundary=test',
    'application/jsonp',
  ]) {
    const headers =
      contentType === undefined ? {} : { 'Content-Type': contentType };
    const result = await send(port, { headers });
    assert.equal(result.status, 415);
    assertPrivate(result);
  }
  assert.equal(seen.length, 0);
});

test('accepts exactly 8 KiB of JSON request body', async (t) => {
  const { port, seen } = await fixture(t);
  const body = JSON.stringify({ token: 'a'.repeat(8192 - 12) });
  assert.equal(Buffer.byteLength(body), 8192);
  const result = await send(port, {
    headers: { 'Content-Type': 'application/json' },
    body,
  });
  assert.equal(result.status, 200);
  assert.equal(Buffer.byteLength(seen[0].body), 8192);
});

test('rejects oversized declared bodies before forwarding anything', async (t) => {
  const { port, seen } = await fixture(t);
  const result = await send(port, {
    headers: { 'Content-Type': 'application/json', 'Content-Length': '8193' },
    body: 'a'.repeat(8193),
  });
  assert.equal(result.status, 413);
  assertPrivate(result);
  assert.equal(seen.length, 0);
});

test('enforces the body limit on chunked requests without a content length', async (t) => {
  const { port, seen } = await fixture(t);
  const result = await send(port, {
    chunks: [Buffer.alloc(4096, 'a'), Buffer.alloc(4097, 'b')],
  });
  assert.equal(result.status, 413);
  assert.equal(seen.length, 0);
});

test('returns a generic 502 when the backend refuses a connection', async (t) => {
  const { port, target } = await fixture(t);
  await close(target);
  const result = await send(port);
  assert.equal(result.status, 502);
  assert.equal(result.body, genericError);
  assertPrivate(result);
  assert.doesNotMatch(result.body, /ECONNREFUSED|127\.0\.0\.1|stack|node:/u);
});

test('does not expose errors from a backend connection that closes unexpectedly', async (t) => {
  const { port } = await fixture(t, (request) => request.socket.destroy());
  const result = await send(port);
  assert.equal(result.status, 502);
  assert.equal(result.body, genericError);
});

test('masks backend server-error bodies and their headers', async (t) => {
  const { port } = await fixture(t, (_request, response) => {
    response.writeHead(500, {
      Location: 'https://private.example/error',
      'Set-Cookie': 'private=secret',
    });
    response.end('private database stack and sandbox credential detail');
  });
  const result = await send(port);
  assert.equal(result.status, 502);
  assert.equal(result.body, genericError);
  assert.equal(result.headers.location, undefined);
  assertPrivate(result);
});

test('forwards bounded backend validation errors without forwarding backend cookies', async (t) => {
  const { port } = await fixture(t, (_request, response) => {
    response.writeHead(400, { 'Set-Cookie': 'private=secret' });
    response.end('Invalid callback token.');
  });
  const result = await send(port);
  assert.equal(result.status, 400);
  assert.equal(result.body, 'Invalid callback token.');
  assertPrivate(result);
});

test('rejects oversized declared backend responses without exposing their content', async (t) => {
  const { port } = await fixture(t, (_request, response) => {
    response.writeHead(200, { 'Content-Length': '8193' });
    response.end('x'.repeat(8193));
  });
  const result = await send(port);
  assert.equal(result.status, 502);
  assert.equal(result.body, genericError);
});

test('rejects oversized chunked backend responses before returning any partial body', async (t) => {
  const { port } = await fixture(t, (_request, response) => {
    response.writeHead(200);
    response.write('private'.repeat(1200));
    response.end('x'.repeat(1000));
  });
  const result = await send(port);
  assert.equal(result.status, 502);
  assert.equal(result.body, genericError);
});

test('rejects an aborted backend response without returning its partial body', async (t) => {
  const { port } = await fixture(t, (_request, response) => {
    response.writeHead(200, { 'Content-Length': '100' });
    response.write('private details');
    response.socket.destroy();
  });
  const result = await send(port);
  assert.equal(result.status, 502);
  assert.equal(result.body, genericError);
});

test(
  'bounds a hanging backend callback to ten seconds',
  { timeout: 15_000 },
  async (t) => {
    const { port } = await fixture(t, () => {});
    const start = Date.now();
    const result = await send(port);
    const elapsed = Date.now() - start;
    assert.equal(result.status, 502);
    assert.equal(result.body, genericError);
    assert.ok(
      elapsed >= 9_000 && elapsed < 13_500,
      `Request lasted ${elapsed} ms`,
    );
  },
);

test('rejects invalid target ports before creating a server', () => {
  for (const targetPort of [0, -1, 65_536, 1.5, NaN, '3000']) {
    assert.throws(
      () => createCallbackProxy({ targetPort }),
      /Invalid callback target port/u,
    );
  }
});
