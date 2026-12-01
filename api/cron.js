// GET /api/cron → lo llama Vercel Cron una vez al día (ver vercel.json) y manda los avisos del día.
// Si defines CRON_SECRET en Vercel, solo acepta llamadas con "Authorization: Bearer <CRON_SECRET>" (Vercel la envía sola).
// Sin CRON_SECRET igual es seguro: no devuelve datos y nunca repite un aviso del mismo día.
import { configured, ensureSchema, send } from './_lib/core.js';
import { runDailyNotifications } from './_lib/push.js';

export default async function cron(req, res) {
  try {
    if (req.method !== 'GET') return send(res, 405, { error: 'method_not_allowed' });
    const secret = process.env.CRON_SECRET;
    if (secret && req.headers.authorization !== `Bearer ${secret}`) return send(res, 401, { error: 'unauthorized' });
    if (!configured().db) return send(res, 503, { error: 'not_configured' });
    await ensureSchema();
    const result = await runDailyNotifications();
    return send(res, 200, { ok: true, sent: result.sent, pending: result.pending });
  } catch (err) {
    console.error(err);
    return send(res, 500, { error: 'server_error' });
  }
}
