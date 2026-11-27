// GET /api/state → tus datos guardados en Neon.
// PUT /api/state { state, baseUpdatedAt, force } → guarda; responde 409 si otro dispositivo guardó después.
// Antes de cada cambio se copia la versión anterior a fz_state_history (se conservan las últimas 60).
import { handler, query, readBody, send } from './_lib/core.js';

const KEEP_VERSIONS = 60;
const MAX_BYTES = 3_500_000;

function validState(s) {
  return s && typeof s === 'object' && !Array.isArray(s)
    && Array.isArray(s.transactions) && Array.isArray(s.accounts) && s.settings && typeof s.settings === 'object';
}

export default handler(['GET', 'PUT'], async (req, res) => {
  if (req.method === 'GET') {
    const [row] = await query('SELECT data, updated_at FROM fz_state WHERE id = 1');
    return send(res, 200, { state: row ? row.data : null, updatedAt: row ? Number(row.updated_at) : 0 });
  }

  const body = await readBody(req);
  if (!validState(body.state)) return send(res, 400, { error: 'invalid_state' });
  const base = body.force ? null : Number(body.baseUpdatedAt || 0);

  const [cur] = await query('SELECT updated_at FROM fz_state WHERE id = 1');
  const serverAt = cur ? Number(cur.updated_at) : 0;
  const now = Math.max(Date.now(), serverAt + 1);
  const json = JSON.stringify({ ...body.state, demo: false, updatedAt: now });
  if (json.length > MAX_BYTES) return send(res, 413, { error: 'too_large' });

  // actualización atómica: copia la versión anterior al historial y guarda la nueva solo si nadie guardó después
  const updated = await query(
    `WITH old AS (
       SELECT data, updated_at FROM fz_state WHERE id = 1 AND ($3::bigint IS NULL OR updated_at <= $3::bigint)
     ), hist AS (
       INSERT INTO fz_state_history (data, updated_at) SELECT data, updated_at FROM old
     )
     UPDATE fz_state SET data = $1::jsonb, updated_at = $2::bigint
     WHERE id = 1 AND ($3::bigint IS NULL OR updated_at <= $3::bigint)
     RETURNING updated_at`,
    [json, now, base]);

  if (!updated.length) {
    const created = await query(
      `INSERT INTO fz_state (id, data, updated_at) VALUES (1, $1::jsonb, $2::bigint)
       ON CONFLICT (id) DO NOTHING RETURNING updated_at`, [json, now]);
    if (!created.length) {
      const [latest] = await query('SELECT updated_at FROM fz_state WHERE id = 1');
      return send(res, 409, { error: 'conflict', updatedAt: latest ? Number(latest.updated_at) : 0 });
    }
  }

  await query(`DELETE FROM fz_state_history WHERE id NOT IN
               (SELECT id FROM fz_state_history ORDER BY id DESC LIMIT ${KEEP_VERSIONS})`);
  return send(res, 200, { updatedAt: now });
});
