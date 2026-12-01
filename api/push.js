// GET  /api/push → llave pública para suscribirse y cuántos dispositivos reciben avisos.
// POST /api/push { action: 'subscribe', subscription } | { action: 'unsubscribe', endpoint } | { action: 'test' }
import { handler, query, readBody, send } from './_lib/core.js';
import { vapidKeys, sendToAll } from './_lib/push.js';

export default handler(['GET', 'POST'], async (req, res) => {
  if (req.method === 'GET') {
    const keys = await vapidKeys();
    const [{ n }] = await query('SELECT count(*)::int AS n FROM fz_push_subs');
    return send(res, 200, { publicKey: keys.publicKey, devices: n });
  }
  const body = await readBody(req);
  if (body.action === 'subscribe') {
    const sub = body.subscription;
    if (!sub || typeof sub.endpoint !== 'string' || !/^https:\/\//.test(sub.endpoint) || !sub.keys || !sub.keys.p256dh || !sub.keys.auth) {
      return send(res, 400, { error: 'invalid_subscription' });
    }
    await query(`INSERT INTO fz_push_subs (endpoint, sub) VALUES ($1, $2::jsonb)
                 ON CONFLICT (endpoint) DO UPDATE SET sub = EXCLUDED.sub`, [sub.endpoint, JSON.stringify(sub)]);
    return send(res, 200, { ok: true });
  }
  if (body.action === 'unsubscribe') {
    await query('DELETE FROM fz_push_subs WHERE endpoint = $1', [String(body.endpoint || '')]);
    return send(res, 200, { ok: true });
  }
  if (body.action === 'test') {
    const sent = await sendToAll({ title: 'Finanzake', body: 'Así te llegarán los avisos de cortes, pagos y nómina.', url: '/#inicio', tag: 'prueba' });
    return send(res, 200, { sent });
  }
  return send(res, 400, { error: 'unknown_action' });
});
