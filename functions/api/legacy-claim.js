// POST /api/legacy-claim {name?, recipes:[{id, createdAt}]} -> {id} | 404 | 410
// Moves the pre-v13 shared book (keys without ':') into a family, proven by knowing recipe ids + createdAt.
import { json, ID_RE, LEGACY_UNTIL, newFamilyId, readBody, listAll, plainRoute } from '../_lib.js';

const DEFAULT_NAME = 'המשפחה';   // header reads "ספר המתכונים של המשפחה"; rename via PATCH /api/f/:fid

export const onRequestPost = plainRoute(async ({ request }, { kv }) => {
  if (Date.now() >= Date.parse(LEGACY_UNTIL)) return json({ error: 'gone' }, 410);
  const body = await readBody(request);
  if (!body || !Array.isArray(body.recipes)) return json({ error: 'bad request' }, 400);
  const pairs = body.recipes.slice(0, 50).filter(p => p && typeof p.id === 'string' && ID_RE.test(p.id) && typeof p.createdAt === 'string' && p.createdAt);
  const noMatch = () => json({ error: 'no match' }, 404);

  // Count distinct pairs matching stored recipes; keyOf maps an id to its KV key.
  const matches = async keyOf => {
    const uniq = [...new Map(pairs.map(p => [p.id, p])).values()];
    const stored = await Promise.all(uniq.map(p => kv.get(keyOf(p.id), 'json')));
    return uniq.filter((p, i) => stored[i] && stored[i].createdAt === p.createdAt).length;
  };

  // At least one real match is always required (an empty book must never hand out its link).
  const needed = n => Math.max(1, Math.min(3, n));

  const cfg = await kv.get('cfg:legacy', 'json');
  if (cfg && cfg.familyId) {
    const names = await listAll(kv, `r:${cfg.familyId}:`);
    if (!names.length) return noMatch();
    return (await matches(id => `r:${cfg.familyId}:${id}`)) >= needed(names.length) ? json({ id: cfg.familyId }) : noMatch();
  }

  const legacy = (await listAll(kv)).filter(k => !k.includes(':') && ID_RE.test(k));
  if (!legacy.length || (await matches(id => id)) < needed(legacy.length)) return noMatch();

  const name = typeof body.name === 'string' && body.name.trim() ? body.name.trim().slice(0, 60) : DEFAULT_NAME;
  const id = newFamilyId();
  const now = new Date().toISOString();
  await kv.put('fam:' + id, JSON.stringify({ id, name, createdAt: now }));
  const items = await Promise.all(legacy.map(k => kv.get(k, 'json')));
  await Promise.all(items.map((r, i) => r && kv.put(`r:${id}:${r.id || legacy[i]}`, JSON.stringify(r))));
  await kv.put('cfg:legacy', JSON.stringify({ familyId: id, migratedAt: now }));
  return json({ id });
});
