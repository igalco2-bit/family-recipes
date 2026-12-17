// Server unit tests for the family API (Pages Functions).
// Runs with `node --test tests/unit/` against the handlers directly, with a Map-backed fake KV.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

const families = await import(new URL('../../functions/api/families.js', import.meta.url));
const famIndex = await import(new URL('../../functions/api/f/[fid]/index.js', import.meta.url));
const recipesRoute = await import(new URL('../../functions/api/f/[fid]/recipes.js', import.meta.url));
const trashRoute = await import(new URL('../../functions/api/f/[fid]/trash.js', import.meta.url));
const restoreRoute = await import(new URL('../../functions/api/f/[fid]/restore.js', import.meta.url));
const backupsIndex = await import(new URL('../../functions/api/f/[fid]/backups/index.js', import.meta.url));
const backupDate = await import(new URL('../../functions/api/f/[fid]/backups/[date].js', import.meta.url));
const backupsRestore = await import(new URL('../../functions/api/f/[fid]/backups/restore.js', import.meta.url));
const legacyClaim = await import(new URL('../../functions/api/legacy-claim.js', import.meta.url));
const oldRecipes = await import(new URL('../../functions/api/recipes.js', import.meta.url));
const scanRoute = await import(new URL('../../functions/api/f/[fid]/scan.js', import.meta.url));
const photoRoute = await import(new URL('../../functions/api/f/[fid]/photo/[pid].js', import.meta.url));
const lib = await import(new URL('../../functions/_lib.js', import.meta.url));

// ---------- fake KV ----------

class FakeKV {
  constructor() {
    this.map = new Map();
    this.putCount = 0;
    this.meta = new Map();
  }
  async getWithMetadata(key, type) {
    return { value: await this.get(key, type), metadata: this.meta.get(key) ?? null };
  }
  async get(key, type) {
    if (!this.map.has(key)) return null;
    const t = typeof type === 'string' ? type : type?.type;
    const v = this.map.get(key);
    if (t === 'json') return typeof v === 'string' ? JSON.parse(v) : structuredClone(v);
    return v;
  }
  async put(key, value, opts) {
    this.putCount++;
    this.map.set(key, value);
    if (opts && opts.metadata) this.meta.set(key, opts.metadata);
  }
  async delete(key) {
    this.map.delete(key);
  }
  async list({ prefix = '' } = {}) {
    const keys = [...this.map.keys()]
      .filter((k) => k.startsWith(prefix))
      .sort()
      .map((name) => ({ name }));
    return { keys, list_complete: true };
  }
  // test helpers (synchronous)
  seed(key, value) {
    this.map.set(key, JSON.stringify(value));
  }
  has(key) {
    return this.map.has(key);
  }
  keysWithPrefix(prefix) {
    return [...this.map.keys()].filter((k) => k.startsWith(prefix)).sort();
  }
  json(key) {
    const v = this.map.get(key);
    return typeof v === 'string' ? JSON.parse(v) : v;
  }
}

function makeEnv() {
  const kv = new FakeKV();
  return { kv, RECIPES: kv };
}

// ---------- request helper ----------

async function call(handler, { method = 'GET', url = '/', body, params = {}, env, extra = {} }) {
  const init = { method, headers: {} };
  if (body !== undefined) {
    init.body = JSON.stringify(body);
    init.headers['content-type'] = 'application/json';
  }
  const request = new Request('http://x' + url, init);
  const res = await handler({ request, env, params, ...extra });
  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    json = undefined;
  }
  return { status: res.status, text, json };
}

const today = () => new Date().toISOString().slice(0, 10);
const daysAgo = (n) => new Date(Date.now() - n * 24 * 60 * 60 * 1000).toISOString();
const NO_FAMILY = 'AAAAAAAAAAAA';

async function makeFamily(env, name = 'משפחת בדיקה') {
  const res = await call(families.onRequestPost, { method: 'POST', url: '/api/families', body: { name }, env });
  assert.equal(res.status, 201);
  // tests assume an empty book: drop the gift recipe (covered by its own tests)
  await env.kv.delete(`r:${res.json.id}:gift-orange-cake`);
  return res.json.id;
}

function recipe(id, overrides = {}) {
  return {
    id,
    name: `מתכון ${id}`,
    category: 'עיקריות',
    videoUrl: '',
    imageUrl: '',
    ingredients: '2 כוסות קמח',
    instructions: 'מערבבים',
    notes: '',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

function putRecipe(env, fid, rec) {
  return call(recipesRoute.onRequest, {
    method: 'PUT',
    url: `/api/f/${fid}/recipes`,
    body: rec,
    params: { fid },
    env,
  });
}

function getRecipes(env, fid) {
  return call(recipesRoute.onRequest, { method: 'GET', url: `/api/f/${fid}/recipes`, params: { fid }, env });
}

function deleteRecipe(env, fid, id) {
  return call(recipesRoute.onRequest, {
    method: 'DELETE',
    url: `/api/f/${fid}/recipes?id=${encodeURIComponent(id)}`,
    params: { fid },
    env,
  });
}

// ---------- families ----------

describe('POST /api/families', () => {
  test('creates a family with a 12-char id and stores fam:<id>', async () => {
    const env = makeEnv();
    const res = await call(families.onRequestPost, {
      method: 'POST',
      url: '/api/families',
      body: { name: 'כהן' },
      env,
    });
    assert.equal(res.status, 201);
    assert.match(res.json.id, /^[A-Za-z0-9]{12}$/);
    assert.equal(res.json.name, 'כהן');
    assert.ok(env.kv.has(`fam:${res.json.id}`));
  });

  test('a new book gets exactly one gift recipe in קינוחים', async () => {
    const env = makeEnv();
    const res = await call(families.onRequestPost, { method: 'POST', url: '/api/families', body: { name: 'כהן' }, env });
    assert.equal(res.status, 201);
    assert.deepEqual(Object.keys(res.json).sort(), ['id', 'name']);
    const gift = env.kv.json(`r:${res.json.id}:gift-orange-cake`);
    assert.equal(gift.category, 'קינוחים');
    assert.equal(gift.name, 'עוגת תפוזים אוורירית');
    assert.ok(gift.ingredients.length > 0 && gift.instructions.length > 0);
    const get = await getRecipes(env, res.json.id);
    assert.equal(get.json.length, 1);
    assert.equal(get.json[0].id, 'gift-orange-cake');
  });

  test('leading "משפחת" is stripped from the stored name', async () => {
    const env = makeEnv();
    const res = await call(families.onRequestPost, { method: 'POST', url: '/api/families', body: { name: 'משפחת לוי' }, env });
    assert.equal(res.status, 201);
    assert.equal(res.json.name, 'לוי');
  });

  test('name that is only "משפחת" is rejected with 400', async () => {
    const env = makeEnv();
    for (const name of ['משפחת', 'משפחת ', ' משפחת - ']) {
      const res = await call(families.onRequestPost, { method: 'POST', url: '/api/families', body: { name }, env });
      assert.equal(res.status, 400);
    }
    assert.equal(env.kv.keysWithPrefix('fam:').length, 0);
  });

  test('empty name is rejected with 400', async () => {
    const env = makeEnv();
    const res = await call(families.onRequestPost, {
      method: 'POST',
      url: '/api/families',
      body: { name: '   ' },
      env,
    });
    assert.equal(res.status, 400);
    assert.equal(env.kv.keysWithPrefix('fam:').length, 0);
  });

  test('61-char name is rejected with 400', async () => {
    const env = makeEnv();
    const res = await call(families.onRequestPost, {
      method: 'POST',
      url: '/api/families',
      body: { name: 'א'.repeat(61) },
      env,
    });
    assert.equal(res.status, 400);
    assert.equal(env.kv.keysWithPrefix('fam:').length, 0);
  });
});

describe('GET /api/f/:fid', () => {
  test('bad fid is rejected with 400', async () => {
    const env = makeEnv();
    const res = await call(famIndex.onRequestGet, { url: '/api/f/abc', params: { fid: 'abc' }, env });
    assert.equal(res.status, 400);
  });

  test('unknown valid fid returns 404', async () => {
    const env = makeEnv();
    const res = await call(famIndex.onRequestGet, {
      url: `/api/f/${NO_FAMILY}`,
      params: { fid: NO_FAMILY },
      env,
    });
    assert.equal(res.status, 404);
  });

  test('existing family returns its name', async () => {
    const env = makeEnv();
    const fid = await makeFamily(env, 'משפחת לוי');
    const res = await call(famIndex.onRequestGet, { url: `/api/f/${fid}`, params: { fid }, env });
    assert.equal(res.status, 200);
    assert.equal(res.json.id, fid);
    assert.equal(res.json.name, 'לוי');
  });
});

// ---------- recipes ----------

describe('recipes', () => {
  test('PUT then GET returns the recipe', async () => {
    const env = makeEnv();
    const fid = await makeFamily(env);
    const put = await putRecipe(env, fid, recipe('r1'));
    assert.equal(put.status, 200);
    assert.deepEqual(put.json, { ok: true });

    const get = await getRecipes(env, fid);
    assert.equal(get.status, 200);
    assert.ok(Array.isArray(get.json));
    assert.ok(get.json.some((r) => r.id === 'r1' && r.name === 'מתכון r1'));
  });

  test('GET and PUT on an unknown family return 404 and write nothing', async () => {
    const env = makeEnv();
    const get = await getRecipes(env, NO_FAMILY);
    assert.equal(get.status, 404);

    const put = await putRecipe(env, NO_FAMILY, recipe('r1'));
    assert.equal(put.status, 404);
    assert.equal(env.kv.putCount, 0);
    assert.equal(env.kv.map.size, 0);
  });

  test('PUT strips unknown fields', async () => {
    const env = makeEnv();
    const fid = await makeFamily(env);
    const put = await putRecipe(env, fid, { ...recipe('r1'), evil: 'x', isAdmin: true });
    assert.equal(put.status, 200);

    const stored = env.kv.json(`r:${fid}:r1`);
    assert.ok(stored);
    assert.equal(stored.evil, undefined);
    assert.equal(stored.isAdmin, undefined);
    assert.equal(stored.name, 'מתכון r1');
  });

  test('DELETE soft-deletes: hidden from GET, value kept with deletedAt', async () => {
    const env = makeEnv();
    const fid = await makeFamily(env);
    await putRecipe(env, fid, recipe('r1'));

    const del = await deleteRecipe(env, fid, 'r1');
    assert.equal(del.status, 200);
    assert.deepEqual(del.json, { ok: true });

    const get = await getRecipes(env, fid);
    assert.equal(get.json.some((r) => r.id === 'r1'), false);

    const stored = env.kv.json(`r:${fid}:r1`);
    assert.ok(stored, 'KV value should still exist');
    assert.ok(stored.deletedAt, 'deletedAt should be set');
  });

  test('DELETE of an unknown id returns 404', async () => {
    const env = makeEnv();
    const fid = await makeFamily(env);
    const del = await deleteRecipe(env, fid, 'nope');
    assert.equal(del.status, 404);
  });

  test('a recipe in family A is not visible in family B', async () => {
    const env = makeEnv();
    const a = await makeFamily(env, 'משפחה א');
    const b = await makeFamily(env, 'משפחה ב');
    await putRecipe(env, a, recipe('shared-id'));

    const getA = await getRecipes(env, a);
    assert.ok(getA.json.some((r) => r.id === 'shared-id'));

    const getB = await getRecipes(env, b);
    assert.equal(getB.status, 200);
    assert.equal(getB.json.some((r) => r.id === 'shared-id'), false);
  });
});

// ---------- trash ----------

describe('trash', () => {
  test('a deleted recipe is listed in the trash', async () => {
    const env = makeEnv();
    const fid = await makeFamily(env);
    await putRecipe(env, fid, recipe('r1'));
    await deleteRecipe(env, fid, 'r1');

    const res = await call(trashRoute.onRequestGet, { url: `/api/f/${fid}/trash`, params: { fid }, env });
    assert.equal(res.status, 200);
    assert.ok(res.json.some((r) => r.id === 'r1'));
  });

  test('a recipe deleted 31 days ago is purged and not listed', async () => {
    const env = makeEnv();
    const fid = await makeFamily(env);
    env.kv.seed(`r:${fid}:old`, recipe('old', { deletedAt: daysAgo(31) }));

    const res = await call(trashRoute.onRequestGet, { url: `/api/f/${fid}/trash`, params: { fid }, env });
    assert.equal(res.status, 200);
    assert.equal(res.json.some((r) => r.id === 'old'), false);
    assert.equal(env.kv.has(`r:${fid}:old`), false);
  });
});

// ---------- restore ----------

describe('restore', () => {
  test('restoring a deleted recipe brings it back to GET', async () => {
    const env = makeEnv();
    const fid = await makeFamily(env);
    await putRecipe(env, fid, recipe('r1'));
    await deleteRecipe(env, fid, 'r1');

    const res = await call(restoreRoute.onRequestPost, {
      method: 'POST',
      url: `/api/f/${fid}/restore`,
      body: { id: 'r1' },
      params: { fid },
      env,
    });
    assert.equal(res.status, 200);
    assert.deepEqual(res.json, { ok: true });

    const get = await getRecipes(env, fid);
    assert.ok(get.json.some((r) => r.id === 'r1'));
    assert.equal(env.kv.json(`r:${fid}:r1`).deletedAt, undefined);
  });

  test('restoring a recipe that is not deleted returns 404', async () => {
    const env = makeEnv();
    const fid = await makeFamily(env);
    await putRecipe(env, fid, recipe('r1'));

    const res = await call(restoreRoute.onRequestPost, {
      method: 'POST',
      url: `/api/f/${fid}/restore`,
      body: { id: 'r1' },
      params: { fid },
      env,
    });
    assert.equal(res.status, 404);
  });
});

// ---------- daily backups ----------

describe('daily backups', () => {
  test('first PUT of the day creates a snapshot of the recipes BEFORE the write', async () => {
    const env = makeEnv();
    const fid = await makeFamily(env);
    env.kv.seed(`r:${fid}:old`, recipe('old'));

    const put = await putRecipe(env, fid, recipe('n1'));
    assert.equal(put.status, 200);

    const bk = env.kv.json(`bk:${fid}:${today()}`);
    assert.ok(bk, 'today snapshot should exist');
    const ids = bk.recipes.map((r) => r.id);
    assert.ok(ids.includes('old'));
    assert.equal(ids.includes('n1'), false);
  });

  test('a second PUT on the same day does not create another snapshot', async () => {
    const env = makeEnv();
    const fid = await makeFamily(env);
    await putRecipe(env, fid, recipe('n1'));
    const before = env.kv.json(`bk:${fid}:${today()}`);
    const bkKeysBefore = env.kv.keysWithPrefix(`bk:${fid}:`);

    await putRecipe(env, fid, recipe('n2'));
    assert.deepEqual(env.kv.keysWithPrefix(`bk:${fid}:`), bkKeysBefore);
    assert.deepEqual(env.kv.json(`bk:${fid}:${today()}`), before);
  });

  test('keeps only the 14 newest snapshots', async () => {
    const env = makeEnv();
    const fid = await makeFamily(env);
    for (let i = 1; i <= 15; i++) {
      const date = `2020-01-${String(i).padStart(2, '0')}`;
      env.kv.seed(`bk:${fid}:${date}`, { date, createdAt: `${date}T00:00:00.000Z`, recipes: [] });
    }

    await putRecipe(env, fid, recipe('n1'));

    const keys = env.kv.keysWithPrefix(`bk:${fid}:`);
    assert.equal(keys.length, 14);
    assert.ok(keys.includes(`bk:${fid}:${today()}`));
    assert.equal(keys.includes(`bk:${fid}:2020-01-01`), false);
    assert.equal(keys.includes(`bk:${fid}:2020-01-02`), false);
    assert.ok(keys.includes(`bk:${fid}:2020-01-03`));
    assert.ok(keys.includes(`bk:${fid}:2020-01-15`));
  });

  test('first GET of the day snapshots the current recipes; second GET does not write again', async () => {
    const env = makeEnv();
    const fid = await makeFamily(env);
    env.kv.seed(`r:${fid}:a`, recipe('a'));
    env.kv.seed(`r:${fid}:b`, recipe('b'));
    const pending = [];
    const extra = { waitUntil: (p) => pending.push(p) };
    const url = `/api/f/${fid}/recipes`;

    const res = await call(recipesRoute.onRequest, { url, params: { fid }, env, extra });
    await Promise.all(pending);
    assert.equal(res.status, 200);
    const bk = env.kv.json(`bk:${fid}:${today()}`);
    assert.deepEqual(bk.recipes.map((r) => r.id).sort(), ['a', 'b']);

    const puts = env.kv.putCount;
    pending.length = 0;
    await call(recipesRoute.onRequest, { url, params: { fid }, env, extra });
    await Promise.all(pending);
    assert.equal(env.kv.putCount, puts);
  });

  test('a backup failure does not fail GET recipes', async () => {
    const env = makeEnv();
    const fid = await makeFamily(env);
    env.kv.seed(`r:${fid}:a`, recipe('a'));
    const origPut = env.kv.put.bind(env.kv);
    env.kv.put = async (k, v) => {
      if (k.startsWith('bk:')) throw new Error('boom');
      return origPut(k, v);
    };
    const url = `/api/f/${fid}/recipes`;
    const pending = [];
    const r1 = await call(recipesRoute.onRequest, { url, params: { fid }, env, extra: { waitUntil: (p) => pending.push(p) } });
    await Promise.all(pending);
    assert.equal(r1.status, 200);
    assert.equal(r1.json.length, 1);
    const r2 = await call(recipesRoute.onRequest, { url, params: { fid }, env });
    assert.equal(r2.status, 200);
  });

  test('POST backups overwrites today snapshot with the current state', async () => {
    const env = makeEnv();
    const fid = await makeFamily(env);
    env.kv.seed(`r:${fid}:a`, recipe('a'));
    env.kv.seed(`r:${fid}:b`, recipe('b'));
    await lib.ensureDailyBackup(env, fid);
    assert.equal(env.kv.json(`bk:${fid}:${today()}`).recipes.length, 2);
    env.kv.seed(`r:${fid}:c`, recipe('c'));

    const res = await call(backupsIndex.onRequestPost, { method: 'POST', url: `/api/f/${fid}/backups`, params: { fid }, env });
    assert.equal(res.status, 200);
    assert.equal(res.json.count, 3);
    assert.equal(res.json.date, today());
    assert.ok(res.json.createdAt);
    assert.equal(env.kv.json(`bk:${fid}:${today()}`).recipes.length, 3);
  });

  test('POST backups still prunes to 14', async () => {
    const env = makeEnv();
    const fid = await makeFamily(env);
    for (let i = 1; i <= 15; i++) {
      const date = `2020-01-${String(i).padStart(2, '0')}`;
      env.kv.seed(`bk:${fid}:${date}`, { date, createdAt: `${date}T00:00:00.000Z`, recipes: [] });
    }
    await call(backupsIndex.onRequestPost, { method: 'POST', url: `/api/f/${fid}/backups`, params: { fid }, env });
    const keys = env.kv.keysWithPrefix(`bk:${fid}:`);
    assert.equal(keys.length, 14);
    assert.ok(keys.includes(`bk:${fid}:${today()}`));
  });

  test('ensureDailyBackup(env, fid, now) writes the snapshot for the given UTC date', async () => {
    const env = makeEnv();
    const fid = await makeFamily(env);
    await lib.ensureDailyBackup(env, fid, new Date('2026-11-30T12:00:00Z'));
    assert.ok(env.kv.has(`bk:${fid}:2026-11-30`));
  });

  test('GET backups lists snapshots newest first with counts', async () => {
    const env = makeEnv();
    const fid = await makeFamily(env);
    env.kv.seed(`bk:${fid}:2026-11-28`, {
      date: '2026-11-28',
      createdAt: '2026-11-28T01:00:00.000Z',
      recipes: [recipe('a')],
    });
    env.kv.seed(`bk:${fid}:2026-11-30`, {
      date: '2026-11-30',
      createdAt: '2026-11-30T01:00:00.000Z',
      recipes: [recipe('a'), recipe('b')],
    });

    const res = await call(backupsIndex.onRequestGet, { url: `/api/f/${fid}/backups`, params: { fid }, env });
    assert.equal(res.status, 200);
    assert.deepEqual(
      res.json.map((b) => [b.date, b.count]),
      [
        ['2026-11-30', 2],
        ['2026-11-28', 1],
      ],
    );
  });

  test('GET backups/:date returns the snapshot', async () => {
    const env = makeEnv();
    const fid = await makeFamily(env);
    env.kv.seed(`bk:${fid}:2026-11-30`, {
      date: '2026-11-30',
      createdAt: '2026-11-30T01:00:00.000Z',
      recipes: [recipe('a')],
    });

    const res = await call(backupDate.onRequestGet, {
      url: `/api/f/${fid}/backups/2026-11-30`,
      params: { fid, date: '2026-11-30' },
      env,
    });
    assert.equal(res.status, 200);
    assert.equal(res.json.date, '2026-11-30');
    assert.equal(res.json.recipes[0].id, 'a');
  });

  test('GET backups/:date with a bad date is rejected', async () => {
    const env = makeEnv();
    const fid = await makeFamily(env);
    const res = await call(backupDate.onRequestGet, {
      url: `/api/f/${fid}/backups/2026-1-1`,
      params: { fid, date: '2026-1-1' },
      env,
    });
    assert.ok([400, 404].includes(res.status), `got ${res.status}`);
  });

  test('GET backups/:date for a missing snapshot returns 404', async () => {
    const env = makeEnv();
    const fid = await makeFamily(env);
    const res = await call(backupDate.onRequestGet, {
      url: `/api/f/${fid}/backups/2026-10-10`,
      params: { fid, date: '2026-10-10' },
      env,
    });
    assert.equal(res.status, 404);
  });

  test('backups/restore brings back snapshot recipes and soft-deletes the rest', async () => {
    const env = makeEnv();
    const fid = await makeFamily(env);
    env.kv.seed(`bk:${fid}:2026-11-30`, {
      date: '2026-11-30',
      createdAt: '2026-11-30T01:00:00.000Z',
      recipes: [recipe('a', { name: 'מתכון א ישן' })],
    });
    await putRecipe(env, fid, recipe('a', { name: 'שונה' }));
    await putRecipe(env, fid, recipe('b'));

    const res = await call(backupsRestore.onRequestPost, {
      method: 'POST',
      url: `/api/f/${fid}/backups/restore`,
      body: { date: '2026-11-30' },
      params: { fid },
      env,
    });
    assert.equal(res.status, 200);
    assert.equal(res.json.restored, 1);
    assert.equal(res.json.removed, 1);

    const get = await getRecipes(env, fid);
    assert.deepEqual(
      get.json.map((r) => [r.id, r.name]),
      [['a', 'מתכון א ישן']],
    );

    const trash = await call(trashRoute.onRequestGet, { url: `/api/f/${fid}/trash`, params: { fid }, env });
    assert.ok(trash.json.some((r) => r.id === 'b'));
  });
});

// ---------- rename ----------
describe('rename family', () => {
  test('PATCH renames; empty or too long name → 400', async () => {
    const env = makeEnv();
    const created = (await call(families.onRequestPost, { method: 'POST', url: '/api/families', body: { name: 'ישן' }, env })).json;
    const params = { fid: created.id };
    const ok = await call(famIndex.onRequestPatch, { method: 'PATCH', url: `/api/f/${created.id}`, body: { name: 'כהן-זרדי' }, params, env });
    assert.equal(ok.status, 200);
    const got = (await call(famIndex.onRequestGet, { method: 'GET', url: `/api/f/${created.id}`, params, env })).json;
    assert.equal(got.name, 'כהן-זרדי');
    const prefixed = await call(famIndex.onRequestPatch, { method: 'PATCH', url: '/x', body: { name: 'משפחת כהן' }, params, env });
    assert.equal(prefixed.status, 200);
    assert.equal(prefixed.json.name, 'כהן');
    const got2 = (await call(famIndex.onRequestGet, { method: 'GET', url: `/api/f/${created.id}`, params, env })).json;
    assert.equal(got2.name, 'כהן');
    assert.equal((await call(famIndex.onRequestPatch, { method: 'PATCH', url: '/x', body: { name: 'משפחת' }, params, env })).status, 400);
    assert.equal((await call(famIndex.onRequestPatch, { method: 'PATCH', url: '/x', body: { name: ' ' }, params, env })).status, 400);
    assert.equal((await call(famIndex.onRequestPatch, { method: 'PATCH', url: '/x', body: { name: 'א'.repeat(61) }, params, env })).status, 400);
  });
});

// ---------- legacy claim: empty store must never hand out a family ----------
describe('legacy claim with an empty store', () => {
  test('no legacy recipes → 404 and nothing created', async () => {
    const env = makeEnv();
    const res = await call(legacyClaim.onRequestPost, { method: 'POST', url: '/api/legacy-claim', body: { recipes: [] }, env });
    assert.equal(res.status, 404);
    assert.ok(!env.kv.has('cfg:legacy'));
  });
});

// ---------- legacy claim ----------

describe('legacy claim', () => {
  const LEGACY_IDS = ['1794324962924', '1794324962925', '1794324962926', '1794324962927', '1794324962928'];

  function seedLegacy(env) {
    LEGACY_IDS.forEach((id, i) => {
      env.kv.seed(
        id,
        recipe(id, {
          name: `מתכון ישן ${i + 1}`,
          createdAt: `2024-01-0${i + 1}T10:00:00.000Z`,
          updatedAt: `2024-01-0${i + 1}T10:00:00.000Z`,
        }),
      );
    });
  }

  const pairs = () =>
    LEGACY_IDS.map((id, i) => ({ id, createdAt: `2024-01-0${i + 1}T10:00:00.000Z` }));

  function claim(env, recipes) {
    return call(legacyClaim.onRequestPost, {
      method: 'POST',
      url: '/api/legacy-claim',
      body: { name: 'ספר ישן', recipes },
      env,
    });
  }

  test('3 correct pairs claim the legacy book: family created with 5 recipes and cfg:legacy', async () => {
    const env = makeEnv();
    seedLegacy(env);

    const res = await claim(env, pairs().slice(0, 3));
    assert.equal(res.status, 200);
    assert.match(res.json.id, /^[A-Za-z0-9]{12}$/);

    const fid = res.json.id;
    assert.ok(env.kv.has(`fam:${fid}`));
    assert.ok(env.kv.has('cfg:legacy'));

    const get = await getRecipes(env, fid);
    assert.equal(get.json.length, 5);

    for (const id of LEGACY_IDS) assert.ok(env.kv.has(id), `legacy key ${id} must remain`);
    assert.ok(!env.kv.has(`r:${fid}:gift-orange-cake`), 'legacy claim must not add the gift');
  });

  test('a second claim with correct pairs returns the same id and creates no new family', async () => {
    const env = makeEnv();
    seedLegacy(env);

    const first = await claim(env, pairs().slice(0, 3));
    const famCount = env.kv.keysWithPrefix('fam:').length;

    const second = await claim(env, pairs().slice(0, 3));
    assert.equal(second.status, 200);
    assert.equal(second.json.id, first.json.id);
    assert.equal(env.kv.keysWithPrefix('fam:').length, famCount);
  });

  test('only 2 correct pairs is rejected with 404', async () => {
    const env = makeEnv();
    seedLegacy(env);
    const wrong = { id: 'no-such-id', createdAt: '2000-01-01T00:00:00.000Z' };
    const res = await claim(env, [pairs()[0], pairs()[1], wrong]);
    assert.equal(res.status, 404);
    assert.equal(env.kv.keysWithPrefix('fam:').length, 0);
  });

  test('wrong createdAt values are rejected with 404', async () => {
    const env = makeEnv();
    seedLegacy(env);
    const wrong = pairs()
      .slice(0, 3)
      .map((p) => ({ ...p, createdAt: '1999-12-31T00:00:00.000Z' }));
    const res = await claim(env, wrong);
    assert.equal(res.status, 404);
    assert.equal(env.kv.keysWithPrefix('fam:').length, 0);
  });

  test('with cfg:legacy set, proof against a soft-deleted recipe still works', async () => {
    const env = makeEnv();
    seedLegacy(env);
    const first = await claim(env, pairs().slice(0, 3));
    const fid = first.json.id;

    await deleteRecipe(env, fid, LEGACY_IDS[0]);

    const res = await claim(env, pairs().slice(0, 3));
    assert.equal(res.status, 200);
    assert.equal(res.json.id, fid);
  });

  // The deadline (LEGACY_UNTIL → 410) is not tested: the claim handler reads the real
  // clock and there is no injectable time hook (no env.NOW) in the current code.
});

// ---------- old endpoint ----------

describe('old /api/recipes', () => {
  test('returns 410 for GET and PUT', async () => {
    const env = makeEnv();
    const get = await call(oldRecipes.onRequest, { method: 'GET', url: '/api/recipes', env });
    assert.equal(get.status, 410);
    assert.equal(get.json.error, 'moved');

    const put = await call(oldRecipes.onRequest, {
      method: 'PUT',
      url: '/api/recipes',
      body: recipe('x'),
      env,
    });
    assert.equal(put.status, 410);
  });
});

// ---------- constants ----------

describe('_lib constants', () => {
  test('FAM_RE accepts 12 alphanumerics only', () => {
    assert.match('AbCdEfGhIjKl', lib.FAM_RE);
    assert.equal(lib.FAM_RE.test('abc'), false);
    assert.equal(lib.FAM_RE.test('AbCdEfGhIjK!'), false);
  });

  test('LEGACY_UNTIL is 2027-02-01T00:00:00Z', () => {
    assert.equal(new Date(lib.LEGACY_UNTIL).getTime(), Date.parse('2027-02-01T00:00:00Z'));
  });
});

// ---------- scan ----------

describe('scan', () => {
  const okBody = { image: 'AAAA', mediaType: 'image/jpeg' };
  const scan = (env, fid, opts) => call(scanRoute.onRequest, { url: `/api/f/${fid}/scan`, params: { fid }, env, ...opts });

  test('GET is 405', async () => {
    const env = makeEnv();
    const fid = await makeFamily(env);
    assert.equal((await scan(env, fid, {})).status, 405);
  });

  test('bad image or media type is 400', async () => {
    const env = makeEnv();
    const fid = await makeFamily(env);
    for (const body of [{}, { image: '', mediaType: 'image/jpeg' }, { image: 'AAAA', mediaType: 'image/gif' }, { image: 5, mediaType: 'image/png' }, { image: 'A'.repeat(7_000_001), mediaType: 'image/png' }]) {
      const res = await scan(env, fid, { method: 'POST', body });
      assert.equal(res.status, 400);
      assert.equal(res.json.error, 'bad image');
    }
  });

  test('missing ANTHROPIC_API_KEY is 503', async () => {
    const env = makeEnv();
    const fid = await makeFamily(env);
    const res = await scan(env, fid, { method: 'POST', body: okBody });
    assert.equal(res.status, 503);
    assert.equal(res.json.error, 'scan not configured');
  });

  test('calls the Messages API and maps its answers', async () => {
    const env = { ...makeEnv(), ANTHROPIC_API_KEY: 'test-key' };
    const fid = await makeFamily(env);
    const realFetch = globalThis.fetch;
    let sent;
    const reply = (status, body) => async (url, init) => { sent = { url, init }; return new Response(JSON.stringify(body), { status }); };
    try {
      globalThis.fetch = reply(200, { stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify({ recipes: [{ name: 'צורוס', category: 'קינוחים', ingredients: 'קמח', instructions: '1. מטגנים', notes: '' }] }) }] });
      const res = await scan(env, fid, { method: 'POST', body: okBody });
      assert.equal(res.status, 200);
      assert.equal(res.json.recipes[0].name, 'צורוס');
      assert.equal(sent.url, 'https://api.anthropic.com/v1/messages');
      assert.equal(sent.init.headers['x-api-key'], 'test-key');
      const req = JSON.parse(sent.init.body);
      assert.equal(req.model, 'claude-opus-5-5');
      assert.equal(req.output_config.format.type, 'json_schema');
      assert.equal(req.messages[0].content[0].source.data, 'AAAA');
      // the photo is kept and served as the recipe's source link
      const m = /^\/api\/f\/(\w+)\/photo\/(\w{12})$/.exec(res.json.photoUrl);
      assert.ok(m, 'photoUrl ' + res.json.photoUrl);
      assert.equal(m[1], fid);
      const photo = await photoRoute.onRequestGet({ params: { fid, pid: m[2] }, env });
      assert.equal(photo.status, 200);
      assert.equal(photo.headers.get('content-type'), 'image/jpeg');
      assert.deepEqual([...new Uint8Array(await photo.arrayBuffer())], [0, 0, 0]);
      for (const params of [{ fid, pid: 'AAAAAAAAAAAA' }, { fid: 'ZZZZZZZZZZZZ', pid: m[2] }, { fid, pid: '../x' }]) {
        assert.equal((await photoRoute.onRequestGet({ params, env })).status, 404);
      }

      const photosBefore = env.kv.keysWithPrefix('ph:').length;
      globalThis.fetch = reply(200, { stop_reason: 'end_turn', content: [{ type: 'text', text: '{"recipes":[]}' }] });
      const none = await scan(env, fid, { method: 'POST', body: okBody });
      assert.equal(none.json.photoUrl, '');
      assert.equal(env.kv.keysWithPrefix('ph:').length, photosBefore);

      globalThis.fetch = reply(401, {});
      assert.equal((await scan(env, fid, { method: 'POST', body: okBody })).status, 503);
      globalThis.fetch = reply(429, {});
      assert.equal((await scan(env, fid, { method: 'POST', body: okBody })).status, 429);
      globalThis.fetch = reply(500, {});
      assert.equal((await scan(env, fid, { method: 'POST', body: okBody })).status, 502);
      globalThis.fetch = reply(200, { stop_reason: 'refusal', content: [] });
      assert.equal((await scan(env, fid, { method: 'POST', body: okBody })).status, 422);
      globalThis.fetch = reply(200, { stop_reason: 'end_turn', content: [{ type: 'text', text: 'not json' }] });
      assert.equal((await scan(env, fid, { method: 'POST', body: okBody })).status, 502);
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  test('sanitizeScan normalizes recipes', () => {
    const out = scanRoute.sanitizeScan({ recipes: [
      { name: ' א ', category: 'לא קיים', ingredients: 5, instructions: ' x ', notes: null },
      { name: '  ', category: 'סלטים' },
      null,
      { name: 'ב', category: 'מרקים', ingredients: 'i', instructions: 'j', notes: 'k' },
    ] });
    assert.deepEqual(out, [
      { name: 'א', category: 'אחר', ingredients: '', instructions: 'x', notes: '' },
      { name: 'ב', category: 'מרקים', ingredients: 'i', instructions: 'j', notes: 'k' },
    ]);
    assert.deepEqual(scanRoute.sanitizeScan(null), []);
  });
});
