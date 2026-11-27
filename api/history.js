// GET /api/history → versiones anteriores guardadas (las más recientes primero).
// POST /api/history { id } → restaura esa versión; la actual pasa al historial.
import { handler, query, readBody, send } from './_lib/core.js';

export default handler(['GET', 'POST'], async (req, res) => {
  if (req.method === 'GET') {
    const rows = await query(
      `SELECT id, updated_at, saved_at,
              COALESCE(jsonb_array_length(data->'transactions'), 0) AS transactions,
              COALESCE(jsonb_array_length(data->'accounts'), 0) AS accounts,
              COALESCE(jsonb_array_length(data->'cards'), 0) AS cards,
              COALESCE(jsonb_array_length(data->'loans'), 0) AS loans
       FROM fz_state_history ORDER BY id DESC LIMIT 30`);
    return send(res, 200, {
      versions: rows.map(r => ({
        id: Number(r.id), updatedAt: Number(r.updated_at), savedAt: r.saved_at,
        transactions: Number(r.transactions), accounts: Number(r.accounts), cards: Number(r.cards), loans: Number(r.loans),
      })),
    });
  }

  const body = await readBody(req);
  const id = Number(body.id);
  if (!Number.isInteger(id) || id < 1) return send(res, 400, { error: 'invalid_id' });
  const [version] = await query('SELECT data FROM fz_state_history WHERE id = $1', [id]);
  if (!version) return send(res, 404, { error: 'not_found' });

  const [cur] = await query('SELECT updated_at FROM fz_state WHERE id = 1');
  const now = Math.max(Date.now(), (cur ? Number(cur.updated_at) : 0) + 1);
  const data = { ...version.data, updatedAt: now };
  await query('INSERT INTO fz_state_history (data, updated_at) SELECT data, updated_at FROM fz_state WHERE id = 1');
  await query(`INSERT INTO fz_state (id, data, updated_at) VALUES (1, $1::jsonb, $2::bigint)
               ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, updated_at = EXCLUDED.updated_at`,
    [JSON.stringify(data), now]);
  return send(res, 200, { updatedAt: now });
});
