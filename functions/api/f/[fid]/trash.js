import { json, familyRecipes, familyRoute } from '../../../_lib.js';

const DAY = 86400000;

export const onRequestGet = familyRoute(async ({ env }, { kv, fid }) => {
  const cutoff = Date.now() - 30 * DAY;
  const deleted = (await familyRecipes(env, fid, { includeDeleted: true })).filter(r => r.deletedAt);
  const keep = [];
  const purge = [];
  for (const r of deleted) (Date.parse(r.deletedAt) < cutoff ? purge : keep).push(r);
  await Promise.all(purge.map(r => kv.delete(`r:${fid}:${r.id}`))); // lazy hard delete
  keep.sort((a, b) => (b.deletedAt > a.deletedAt ? 1 : b.deletedAt < a.deletedAt ? -1 : 0));
  return json(keep);
});
