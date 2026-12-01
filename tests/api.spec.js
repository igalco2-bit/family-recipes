import { test, expect } from '@playwright/test';

// Real requests against the local functions (no page.route mocks).
// baseURL from playwright.config.js is used for the relative paths.

const NAME = 'בדיקת API';
const ID = 'test-api-1';
const EVIL_ID = 'test-api-evil';

test.describe.configure({ mode: 'serial' });

let FID;
let base;

test.beforeAll(async ({ request }) => {
  const res = await request.post('/api/families', { data: { name: 'משפחת API' } });
  expect(res.status()).toBe(201);
  FID = (await res.json()).id;
  base = `/api/f/${FID}/recipes`;
});

async function listRecipes(request) {
  const res = await request.get(base);
  expect(res.status()).toBe(200);
  return res.json();
}

test.describe('families API', () => {
  test('POST /api/families creates a family with a 12-char id', async ({ request }) => {
    const res = await request.post('/api/families', { data: { name: 'משפחה חדשה' } });
    expect(res.status()).toBe(201);
    const body = await res.json();
    expect(body.id).toMatch(/^[A-Za-z0-9]{12}$/);
    expect(body.name).toBe('משפחה חדשה');
  });

  test('GET /api/f/:fid returns the family name', async ({ request }) => {
    const res = await request.get(`/api/f/${FID}`);
    expect(res.status()).toBe(200);
    expect((await res.json()).name).toBe('משפחת API');
  });

  test('unknown family returns 404', async ({ request }) => {
    const res = await request.get('/api/f/AAAAAAAAAAAA/recipes');
    expect(res.status()).toBe(404);
  });
});

test.describe('recipes API', () => {
  test('PUT, GET, DELETE round trip', async ({ request }) => {
    const put = await request.put(base, {
      data: { id: ID, name: NAME, category: 'אחר', ingredients: 'קמח' },
    });
    expect(put.status()).toBe(200);

    const afterPut = await listRecipes(request);
    expect(Array.isArray(afterPut)).toBe(true);
    expect(afterPut).toContainEqual(expect.objectContaining({ id: ID, name: NAME }));

    const del = await request.delete(`${base}?id=${ID}`);
    expect(del.status()).toBe(200);

    const afterDelete = await listRecipes(request);
    expect(afterDelete.map((r) => r.id)).not.toContain(ID);
  });

  test('PUT on an unknown family returns 404', async ({ request }) => {
    const res = await request.put('/api/f/AAAAAAAAAAAA/recipes', {
      data: { id: 'test-api-ghost', name: NAME },
    });
    expect(res.status()).toBe(404);
  });

  test('PUT with empty name is rejected with 400', async ({ request }) => {
    const res = await request.put(base, {
      data: { id: 'test-api-empty', name: '' },
    });
    expect(res.status()).toBe(400);
  });

  test('PUT with an invalid id is rejected with 400', async ({ request }) => {
    const res = await request.put(base, {
      data: { id: 'bad id!', name: NAME },
    });
    expect(res.status()).toBe(400);
  });

  test('DELETE with a path-traversal id is rejected with 400', async ({ request }) => {
    const res = await request.delete(`${base}?id=../x`);
    expect(res.status()).toBe(400);
  });

  test('PUT keeps only whitelisted fields', async ({ request }) => {
    const put = await request.put(base, {
      data: { id: EVIL_ID, name: NAME, evil: 'x' },
    });
    expect(put.status()).toBe(200);

    const stored = (await listRecipes(request)).find((r) => r.id === EVIL_ID);
    expect(stored).toBeDefined();
    expect(stored).toHaveProperty('name', NAME);
    expect(stored).not.toHaveProperty('evil');
  });
});

test.describe('old recipes endpoint', () => {
  test('/api/recipes returns 410', async ({ request }) => {
    const get = await request.get('/api/recipes');
    expect(get.status()).toBe(410);
    expect((await get.json()).error).toBe('moved');

    const put = await request.put('/api/recipes', { data: { id: 'test-api-old', name: NAME } });
    expect(put.status()).toBe(410);
  });
});

test.describe('fetch-recipe API', () => {
  test('localhost url is rejected with 400', async ({ request }) => {
    const res = await request.get(`/api/fetch-recipe?url=${encodeURIComponent('http://localhost/')}`);
    expect(res.status()).toBe(400);
  });

  test('non-URL input is rejected with 400', async ({ request }) => {
    const res = await request.get('/api/fetch-recipe?url=notaurl');
    expect(res.status()).toBe(400);
  });
});
