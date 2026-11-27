// POST /api/logout → cierra la sesión borrando la cookie.
import { clearCookie, sameOrigin, send } from './_lib/core.js';

export default function logout(req, res) {
  if (req.method !== 'POST') return send(res, 405, { error: 'method_not_allowed' });
  if (!sameOrigin(req)) return send(res, 403, { error: 'bad_origin' });
  res.setHeader('Set-Cookie', clearCookie(req));
  return send(res, 200, { ok: true });
}
