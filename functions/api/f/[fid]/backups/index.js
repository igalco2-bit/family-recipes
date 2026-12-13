import { json, listAll, familyRoute, writeBackup } from '../../../../_lib.js';

export const onRequestPost = familyRoute(async ({ env }, { fid }) => json(await writeBackup(env, fid)));

export const onRequestGet = familyRoute(async (_ctx, { kv, fid }) => {
  const prefix = `bk:${fid}:`;
  const names = await listAll(kv, prefix);
  const snaps = await Promise.all(names.map(n => kv.get(n, 'json')));
  const out = names.map((n, i) => snaps[i] && {
    date: n.slice(prefix.length),
    count: Array.isArray(snaps[i].recipes) ? snaps[i].recipes.length : 0,
    createdAt: snaps[i].createdAt,
  }).filter(Boolean);
  out.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  return json(out);
});
