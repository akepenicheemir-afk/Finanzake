// POST /api/login { password } → inicia sesión con una cookie segura. Bloquea tras varios intentos fallidos.
import { handler, query, passwordOk, sessionCookie, clientIp, readBody, send } from './_lib/core.js';

const WINDOW_MS = 15 * 60 * 1000;
const MAX_FAILS = 8;

export default handler(['POST'], async (req, res) => {
  const ip = clientIp(req);
  const now = Date.now();
  const [row] = await query('SELECT fails, first_at FROM fz_login_attempts WHERE ip = $1', [ip]);
  const inWindow = row && now - Number(row.first_at) < WINDOW_MS;
  if (inWindow && Number(row.fails) >= MAX_FAILS) {
    return send(res, 429, { error: 'too_many_attempts', retryInMinutes: Math.ceil((WINDOW_MS - (now - Number(row.first_at))) / 60000) });
  }
  const body = await readBody(req);
  if (!passwordOk(body.password)) {
    await new Promise(r => setTimeout(r, 500));
    if (inWindow) await query('UPDATE fz_login_attempts SET fails = fails + 1 WHERE ip = $1', [ip]);
    else await query(`INSERT INTO fz_login_attempts (ip, fails, first_at) VALUES ($1, 1, $2)
                      ON CONFLICT (ip) DO UPDATE SET fails = 1, first_at = $2`, [ip, now]);
    return send(res, 401, { error: 'bad_password', remaining: Math.max(0, MAX_FAILS - ((inWindow ? Number(row.fails) : 0) + 1)) });
  }
  await query('DELETE FROM fz_login_attempts WHERE ip = $1', [ip]);
  res.setHeader('Set-Cookie', sessionCookie(req));
  return send(res, 200, { ok: true });
}, { auth: false });
