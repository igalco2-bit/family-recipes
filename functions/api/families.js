// POST /api/families {name} -> 201 {id, name}
import { json, newFamilyId, readBody, plainRoute } from '../_lib.js';
import { giftRecipe } from '../_gift.js';

export const onRequestPost = plainRoute(async ({ request }, { kv }) => {
  const body = await readBody(request);
  const name = body && typeof body.name === 'string' ? body.name.trim().replace(/^משפחת(?:[\s\-־]+|$)/, '').trim() : '';
  if (!name || name.length > 60) return json({ error: 'bad name' }, 400);
  const id = newFamilyId();
  await kv.put('fam:' + id, JSON.stringify({ id, name, createdAt: new Date().toISOString() }));
  const gift = giftRecipe();
  await kv.put('r:' + id + ':' + gift.id, JSON.stringify(gift));
  return json({ id, name }, 201);
});
