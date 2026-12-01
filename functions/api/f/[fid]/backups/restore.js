// Restore a snapshot: write its recipes, soft-delete current ones that are not in it.
import { json, DATE_RE, readBody, cleanRecipe, familyRecipes, ensureDailyBackup, familyRoute } from '../../../../_lib.js';

export const onRequestPost = familyRoute(async ({ request, env }, { kv, fid }) => {
  const body = await readBody(request);
  const date = body && body.date;
  if (typeof date !== 'string' || !DATE_RE.test(date)) return json({ error: 'bad date' }, 400);
  const snap = await kv.get(`bk:${fid}:${date}`, 'json'); // read before the backup so pruning cannot remove it
  if (!snap || !Array.isArray(snap.recipes)) return json({ error: 'not found' }, 404);
  await ensureDailyBackup(env, fid);

  const restore = snap.recipes.map(cleanRecipe).filter(Boolean);
  const ids = new Set(restore.map(r => r.id));
  const extra = (await familyRecipes(env, fid)).filter(r => !ids.has(r.id));
  const now = new Date().toISOString();
  await Promise.all([
    ...restore.map(r => kv.put(`r:${fid}:${r.id}`, JSON.stringify(r))),
    ...extra.map(r => kv.put(`r:${fid}:${r.id}`, JSON.stringify({ ...r, deletedAt: now }))),
  ]);
  return json({ restored: restore.length, removed: extra.length });
});
