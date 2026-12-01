// Notificaciones push: llaves VAPID guardadas en Neon (se crean solas) y envío a los dispositivos suscritos.
import webpush from 'web-push';
import { query } from './core.js';
import '../../shared/schedule.js';

const S = globalThis.FZSchedule;

export async function vapidKeys() {
  const [row] = await query("SELECT value FROM fz_config WHERE key = 'vapid'");
  if (row) return row.value;
  const keys = webpush.generateVAPIDKeys();
  await query("INSERT INTO fz_config (key, value) VALUES ('vapid', $1::jsonb) ON CONFLICT (key) DO NOTHING", [JSON.stringify(keys)]);
  const [again] = await query("SELECT value FROM fz_config WHERE key = 'vapid'");
  return again.value;
}

function subject() {
  if (process.env.VAPID_SUBJECT) return process.env.VAPID_SUBJECT;
  const host = process.env.VERCEL_PROJECT_PRODUCTION_URL || process.env.VERCEL_URL;
  return host ? `https://${host}` : 'https://localhost';
}

/** Envía un mensaje a todos los dispositivos; borra suscripciones vencidas. Devuelve cuántos lo recibieron. */
export async function sendToAll(message) {
  const keys = await vapidKeys();
  const subs = await query('SELECT endpoint, sub FROM fz_push_subs');
  let ok = 0;
  for (const { endpoint, sub } of subs) {
    try {
      await webpush.sendNotification(sub, JSON.stringify(message), {
        vapidDetails: { subject: subject(), publicKey: keys.publicKey, privateKey: keys.privateKey },
        TTL: 60 * 60 * 12,
        urgency: 'normal',
      });
      ok++;
    } catch (err) {
      if (err && (err.statusCode === 404 || err.statusCode === 410)) await query('DELETE FROM fz_push_subs WHERE endpoint = $1', [endpoint]);
      else console.error('push', err && err.statusCode, err && err.body);
    }
  }
  return ok;
}

/** Fecha de hoy (AAAA-MM-DD) en la zona horaria del usuario. */
export function todayIn(tz) {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone: tz || 'America/Mexico_City', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
    const get = t => parts.find(p => p.type === t).value;
    return `${get('year')}-${get('month')}-${get('day')}`;
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

/** Avisos del día según los datos guardados; no repite un aviso ya enviado hoy. */
export async function runDailyNotifications() {
  const [row] = await query('SELECT data FROM fz_state WHERE id = 1');
  if (!row) return { sent: 0, pending: 0, reason: 'sin datos' };
  const state = row.data;
  if (state.demo) return { sent: 0, pending: 0, reason: 'datos de ejemplo' };
  const today = todayIn(state.settings && state.settings.timezone);
  let fmt;
  try { fmt = new Intl.NumberFormat('es-MX', { style: 'currency', currency: (state.settings && state.settings.currency) || 'MXN' }); } catch { fmt = new Intl.NumberFormat('es-MX'); }
  let list = S.notifications(state, today, n => fmt.format(n));
  const fresh = [];
  for (const n of list) {
    const inserted = await query('INSERT INTO fz_notify_log (key) VALUES ($1) ON CONFLICT (key) DO NOTHING RETURNING key', [n.key]);
    if (inserted.length) fresh.push(n);
  }
  list = fresh;
  let sent = 0;
  if (list.length > 3) {
    sent += await sendToAll({ title: `Tienes ${list.length} pagos y registros para hoy`, body: list.slice(0, 3).map(n => n.title).join(' · ') + '…', url: '/#inicio', tag: 'resumen' });
  } else {
    for (const n of list) sent += await sendToAll({ title: n.title, body: n.body, url: n.url, tag: n.tag });
  }
  await query("DELETE FROM fz_notify_log WHERE sent_at < now() - interval '90 days'");
  return { sent, pending: list.length, today };
}
