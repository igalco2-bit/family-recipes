// Shared helpers for the family-cookbook API (see docs/families-spec.md).
export const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });

export const FIELDS = ['name', 'category', 'videoUrl', 'imageUrl', 'ingredients', 'instructions', 'notes', 'createdAt', 'updatedAt'];
export const ID_RE = /^[\w-]{1,64}$/;
export const FAM_RE = /^[A-Za-z0-9]{12}$/;
export const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
export const LEGACY_UNTIL = '2027-02-01T00:00:00Z';
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
const KEEP_BACKUPS = 14;

export function newFamilyId() {
  let out = '';
  while (out.length < 12) {
    for (const b of crypto.getRandomValues(new Uint8Array(24))) {
      if (b < 248 && out.length < 12) out += ALPHABET[b % 62]; // 248 = 62*4, no modulo bias
    }
  }
  return out;
}

// Optional global access code; returns a 401 Response or null.
export function checkCode(request, env) {
  const code = env.FAMILY_CODE;
  if (code && request.headers.get('x-family-code') !== code) return json({ error: 'unauthorized' }, 401);
  return null;
}

// Parsed JSON object body, or null when malformed / not an object.
export async function readBody(request) {
  try {
    const b = await request.json();
    return b && typeof b === 'object' && !Array.isArray(b) ? b : null;
  } catch { return null; }
}

export const getFamily = (env, fid) => env.RECIPES.get('fam:' + fid, 'json');

// All key names under a prefix (no prefix = every key), following pagination.
export async function listAll(kv, prefix) {
  const names = [];
  let cursor;
  do {
    const opts = {};
    if (prefix) opts.prefix = prefix;
    if (cursor) opts.cursor = cursor;
    const page = await kv.list(opts);
    for (const k of page.keys) names.push(k.name);
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);
  return names;
}

export async function familyRecipes(env, fid, { includeDeleted = false } = {}) {
  const names = await listAll(env.RECIPES, `r:${fid}:`);
  const items = (await Promise.all(names.map(n => env.RECIPES.get(n, 'json')))).filter(Boolean);
  return includeDeleted ? items : items.filter(r => !r.deletedAt);
}

// Whitelist FIELDS (+ id), cap length. null when the recipe is invalid.
export function cleanRecipe(r) {
  if (!r || typeof r !== 'object' || typeof r.id !== 'string' || !ID_RE.test(r.id) || typeof r.name !== 'string' || !r.name.trim()) return null;
  const clean = { id: r.id };
  for (const f of FIELDS) clean[f] = typeof r[f] === 'string' ? r[f].slice(0, 20000) : '';
  return clean;
}

// One snapshot per family per UTC day; keep only the 14 newest.
export async function writeBackup(env, fid, now = new Date()) {
  const kv = env.RECIPES;
  const date = now.toISOString().slice(0, 10);
  const createdAt = now.toISOString();
  const recipes = await familyRecipes(env, fid);
  await kv.put(`bk:${fid}:${date}`, JSON.stringify({ date, createdAt, recipes }));
  const keys = (await listAll(kv, `bk:${fid}:`)).sort().reverse();
  await Promise.all(keys.slice(KEEP_BACKUPS).map(k => kv.delete(k)));
  return { date, count: recipes.length, createdAt };
}

export async function ensureDailyBackup(env, fid, now = new Date()) {
  const date = now.toISOString().slice(0, 10);
  if (await env.RECIPES.get(`bk:${fid}:${date}`)) return;
  await writeBackup(env, fid, now);
}

// Wraps a /api/f/:fid handler: code check, storage, fid + family validation, error handling.
// fn(ctx, { kv, fid, family }) -> Response
export const familyRoute = fn => async ctx => {
  const bad = checkCode(ctx.request, ctx.env);
  if (bad) return bad;
  if (!ctx.env.RECIPES) return json({ error: 'storage not configured' }, 500);
  try {
    const fid = ctx.params && ctx.params.fid;
    if (typeof fid !== 'string' || !FAM_RE.test(fid)) return json({ error: 'bad family id' }, 400);
    const family = await getFamily(ctx.env, fid);
    if (!family) return json({ error: 'family not found' }, 404);
    return await fn(ctx, { kv: ctx.env.RECIPES, fid, family });
  } catch (e) {
    return json({ error: 'server error' }, 500);
  }
};

// Same wrapper for routes that are not tied to a family.
export const plainRoute = fn => async ctx => {
  const bad = checkCode(ctx.request, ctx.env);
  if (bad) return bad;
  if (!ctx.env.RECIPES) return json({ error: 'storage not configured' }, 500);
  try { return await fn(ctx, { kv: ctx.env.RECIPES }); }
  catch (e) { return json({ error: 'server error' }, 500); }
};
