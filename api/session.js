// GET /api/session → si el servidor está configurado y si hay sesión iniciada.
import { configured, isAuthed, send } from './_lib/core.js';

export default function session(req, res) {
  if (req.method !== 'GET') return send(res, 405, { error: 'method_not_allowed' });
  const cfg = configured();
  return send(res, 200, { app: 'finanzake', configured: cfg, authed: !!(cfg.db && isAuthed(req)) });
}
