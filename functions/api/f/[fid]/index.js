import { json, familyRoute, readBody } from '../../../_lib.js';

export const onRequestGet = familyRoute(async (_ctx, { family }) =>
  json({ id: family.id, name: family.name, createdAt: family.createdAt }));

// PATCH /api/f/:fid {name} -> rename the family book (1–60 chars).
export const onRequestPatch = familyRoute(async ({ request }, { kv, fid, family }) => {
  const body = await readBody(request);
  const name = body && typeof body.name === 'string' ? body.name.trim().replace(/^משפחת(?:[\s\-־]+|$)/, '').trim() : '';
  if (!name || name.length > 60) return json({ error: 'bad name' }, 400);
  const updated = { ...family, name };
  await kv.put('fam:' + fid, JSON.stringify(updated));
  return json({ id: fid, name });
});
