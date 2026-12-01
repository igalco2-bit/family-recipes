import { json, ID_RE, readBody, ensureDailyBackup, familyRoute } from '../../../_lib.js';

export const onRequestPost = familyRoute(async ({ request, env }, { kv, fid }) => {
  const body = await readBody(request);
  const id = body && body.id;
  if (typeof id !== 'string' || !ID_RE.test(id)) return json({ error: 'bad id' }, 400);
  const key = `r:${fid}:${id}`;
  const r = await kv.get(key, 'json');
  if (!r || !r.deletedAt) return json({ error: 'not found' }, 404);
  await ensureDailyBackup(env, fid);
  const { deletedAt, ...rest } = r;
  await kv.put(key, JSON.stringify(rest));
  return json({ ok: true });
});
