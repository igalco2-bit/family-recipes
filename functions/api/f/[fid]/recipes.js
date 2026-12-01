// GET / PUT / DELETE ?id= on a family's recipes (DELETE is a soft delete).
import { json, ID_RE, readBody, cleanRecipe, familyRecipes, ensureDailyBackup, familyRoute } from '../../../_lib.js';

export const onRequest = familyRoute(async ({ request, env }, { kv, fid }) => {
  const m = request.method;
  if (m === 'GET') return json(await familyRecipes(env, fid));

  if (m === 'PUT') {
    const clean = cleanRecipe(await readBody(request));
    if (!clean) return json({ error: 'bad recipe' }, 400);
    await ensureDailyBackup(env, fid);
    await kv.put(`r:${fid}:${clean.id}`, JSON.stringify(clean));
    return json({ ok: true });
  }

  if (m === 'DELETE') {
    const id = new URL(request.url).searchParams.get('id') || '';
    if (!ID_RE.test(id)) return json({ error: 'bad id' }, 400);
    const key = `r:${fid}:${id}`;
    const r = await kv.get(key, 'json');
    if (!r) return json({ error: 'not found' }, 404);
    if (!r.deletedAt) {
      await ensureDailyBackup(env, fid);
      await kv.put(key, JSON.stringify({ ...r, deletedAt: new Date().toISOString() }));
    }
    return json({ ok: true });
  }

  return json({ error: 'method not allowed' }, 405);
});
