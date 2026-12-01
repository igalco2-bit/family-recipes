import { json, DATE_RE, familyRoute } from '../../../../_lib.js';

export const onRequestGet = familyRoute(async ({ params }, { kv, fid }) => {
  if (!DATE_RE.test(params.date || '')) return json({ error: 'bad date' }, 400);
  const snap = await kv.get(`bk:${fid}:${params.date}`, 'json');
  return snap ? json(snap) : json({ error: 'not found' }, 404);
});
