const mailpitSendUrl = 'http://127.0.0.1:8025/api/v1/send';
const defaultAppOrigin = 'http://localhost:5173';
const loopbackHosts = new Set(['localhost', '127.0.0.1', '[::1]']);

export const PASSWORD_RESET_TTL_MS = 30 * 60 * 1000;

export function passwordResetOrigin(): string | undefined {
  if (process.env.NODE_ENV === 'production') return undefined;
  try {
    const url = new URL(process.env.APP_ORIGIN ?? defaultAppOrigin);
    if (
      (url.protocol === 'http:' || url.protocol === 'https:') &&
      loopbackHosts.has(url.hostname) &&
      !url.username &&
      !url.password &&
      url.pathname === '/' &&
      !url.search &&
      !url.hash
    ) {
      return url.origin;
    }
  } catch {
    return undefined;
  }
}

export async function sendPasswordResetMail(
  email: string,
  origin: string,
  token: string,
): Promise<boolean> {
  const url = new URL(origin);
  url.hash = `resetPassword=${token}`;
  try {
    const response = await fetch(mailpitSendUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        From: { Email: 'hesap@sepetim.test', Name: 'Sepetim' },
        To: [{ Email: email }],
        Subject: 'Sepetim parola sıfırlama',
        Text: [
          'Parolanı sıfırlamak için 30 dakika içinde bu bağlantıyı aç:',
          url.href,
          'Bu isteği sen göndermediysen bu e-postayı yok sayabilirsin.',
        ].join('\n\n'),
      }),
      redirect: 'error',
      signal: AbortSignal.timeout(2_000),
    });
    await response.body?.cancel();
    return response.ok;
  } catch {
    return false;
  }
}
