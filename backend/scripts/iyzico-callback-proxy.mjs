import http from 'node:http';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const maxBytes = 8 * 1024;
const timeoutMs = 10_000;
const callbackPath =
  /^\/payments\/iyzico\/callback\/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const unavailable = 'Callback service unavailable.';

function validPort(value) {
  return Number.isInteger(value) && value >= 1 && value <= 65_535;
}

/** Exposes only the canonical Iyzico callback route to a local HTTPS tunnel. */
export function createCallbackProxy({ targetPort = 3000 } = {}) {
  if (!validPort(targetPort))
    throw new TypeError('Invalid callback target port.');

  const server = http.createServer(
    { maxHeaderSize: maxBytes },
    (incoming, outgoing) => {
      outgoing.setHeader('Cache-Control', 'no-store');
      outgoing.setHeader('X-Sepetim-Callback-Proxy', '1');
      outgoing.setHeader('Referrer-Policy', 'no-referrer');
      outgoing.setHeader('X-Content-Type-Options', 'nosniff');
      outgoing.setHeader('Connection', 'close');

      let settled = false;
      let upstream;
      const deadline = setTimeout(() => fail(502, unavailable), timeoutMs);
      deadline.unref();

      function finish(statusCode, body, location) {
        if (settled || outgoing.destroyed) return;
        settled = true;
        clearTimeout(deadline);
        outgoing.statusCode = statusCode;
        outgoing.setHeader('Content-Type', 'text/plain; charset=utf-8');
        if (location !== undefined) outgoing.setHeader('Location', location);
        outgoing.end(body);
      }

      function fail(statusCode, message) {
        if (settled) return;
        upstream?.destroy();
        incoming.resume();
        finish(statusCode, message);
      }

      outgoing.on('close', () => {
        clearTimeout(deadline);
        upstream?.destroy();
      });
      incoming.on('aborted', () => {
        settled = true;
        clearTimeout(deadline);
        upstream?.destroy();
        outgoing.destroy();
      });
      incoming.on('error', () => fail(502, unavailable));

      // Match the raw target: no URL decoding, query strings, aliases, or redirects.
      if (
        incoming.method !== 'POST' ||
        !callbackPath.test(incoming.url ?? '')
      ) {
        fail(404, 'Not found.');
        return;
      }

      const contentType = incoming.headers['content-type'];
      const mediaType =
        typeof contentType === 'string'
          ? contentType.split(';', 1)[0].trim().toLowerCase()
          : '';
      if (
        !['application/x-www-form-urlencoded', 'application/json'].includes(
          mediaType,
        )
      ) {
        fail(415, 'Unsupported content type.');
        return;
      }

      const declaredLength = incoming.headers['content-length'];
      if (declaredLength !== undefined && Number(declaredLength) > maxBytes) {
        fail(413, 'Callback body too large.');
        return;
      }

      const chunks = [];
      let size = 0;
      incoming.on('data', (chunk) => {
        if (settled) return;
        size += chunk.length;
        if (size > maxBytes) {
          fail(413, 'Callback body too large.');
          return;
        }
        chunks.push(chunk);
      });
      incoming.on('end', () => {
        if (settled) return;
        const body = Buffer.concat(chunks, size);
        const headers = {
          'content-type': contentType,
          'content-length': body.length,
        };
        for (const name of ['origin', 'sec-fetch-site']) {
          const value = incoming.headers[name];
          if (typeof value === 'string') headers[name] = value;
        }
        upstream = http.request(
          {
            hostname: '127.0.0.1',
            port: targetPort,
            method: 'POST',
            path: incoming.url,
            headers,
            agent: false,
          },
          (response) => {
            if (settled) {
              response.destroy();
              return;
            }
            const statusCode = response.statusCode ?? 502;
            const responseLength = response.headers['content-length'];
            if (
              statusCode >= 500 ||
              (responseLength !== undefined &&
                Number(responseLength) > maxBytes)
            ) {
              response.destroy();
              fail(502, unavailable);
              return;
            }
            const responseChunks = [];
            let responseSize = 0;
            response.on('data', (chunk) => {
              if (settled) return;
              responseSize += chunk.length;
              if (responseSize > maxBytes) {
                response.destroy();
                fail(502, unavailable);
                return;
              }
              responseChunks.push(chunk);
            });
            response.on('aborted', () => fail(502, unavailable));
            response.on('error', () => fail(502, unavailable));
            response.on('end', () => {
              if (settled) return;
              const location = response.headers.location;
              finish(
                statusCode,
                Buffer.concat(responseChunks, responseSize),
                location,
              );
            });
          },
        );
        upstream.on('error', () => fail(502, unavailable));
        upstream.end(body);
      });
    },
  );

  server.requestTimeout = timeoutMs;
  server.headersTimeout = timeoutMs;
  server.keepAliveTimeout = 1_000;
  return server;
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const rawPort = process.env.IYZICO_CALLBACK_PROXY_PORT;
  const port =
    rawPort === undefined
      ? 4319
      : /^[1-9]\d{0,4}$/u.test(rawPort)
        ? Number(rawPort)
        : NaN;
  if (!validPort(port)) {
    process.stderr.write(
      'IYZICO_CALLBACK_PROXY_PORT must be an integer from 1 to 65535.\n',
    );
    process.exitCode = 1;
  } else {
    const server = createCallbackProxy();
    server.on('error', () => {
      process.stderr.write('Callback proxy could not start.\n');
      process.exitCode = 1;
    });
    server.listen(port, '127.0.0.1', () => {
      process.stdout.write(
        `Callback-only proxy listening at http://127.0.0.1:${port}\n`,
      );
    });
    const close = () => {
      server.close();
      server.closeAllConnections();
    };
    process.once('SIGINT', close);
    process.once('SIGTERM', close);
  }
}
