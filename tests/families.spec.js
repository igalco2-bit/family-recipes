import { test, expect } from '@playwright/test';

// Family books: landing page, join by link, not-found, legacy move, trash, backups, share.
// Most tests mock the family API with page.route; the "create family" test uses the real server.

const FID = 'TestFamily01';
const LEGACY_FID = 'LegacyFam001';
const JOIN_FID = 'AbCdEfGhIjKl';

function makeRecipe(id, name, overrides = {}) {
  return {
    id,
    name,
    category: 'עיקריות',
    videoUrl: '',
    imageUrl: '',
    ingredients: '',
    instructions: '',
    notes: '',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

// Seeds localStorage once per tab session, so a redirect or reload does not re-seed
// (the legacy test relies on the old key being removed by the app).
async function seedStorage(page, entries) {
  await page.addInitScript((list) => {
    if (sessionStorage.getItem('seeded')) return;
    sessionStorage.setItem('seeded', '1');
    for (const [key, value] of list) localStorage.setItem(key, value);
  }, entries);
}

async function mockFamily(page, fid = FID, { name = 'משפחת בדיקה', recipes = [], trash = [], backups = [], status = 200 } = {}) {
  await page.route(`**/api/f/${fid}**`, (route) => {
    const req = route.request();
    const { pathname } = new URL(req.url());
    const isGet = req.method() === 'GET';
    if (pathname === `/api/f/${fid}`) {
      if (status !== 200) return route.fulfill({ status, json: { error: 'family not found' } });
      return route.fulfill({ json: { id: fid, name, createdAt: '2026-01-01T00:00:00.000Z' } });
    }
    if (isGet && pathname.endsWith('/recipes')) return route.fulfill({ json: recipes });
    if (isGet && pathname.endsWith('/trash')) return route.fulfill({ json: trash });
    if (isGet && pathname.endsWith('/backups')) return route.fulfill({ json: backups });
    return route.fulfill({ json: { ok: true } });
  });
}

// The card is the nearest ancestor of the recipe's h3 that holds its view button.
function cardFor(page, name) {
  return page
    .locator('h3', { hasText: name })
    .locator('xpath=ancestor::*[.//button[normalize-space()="צפה במתכון"]][1]');
}

test.describe('landing', () => {
  test('empty storage shows the landing page', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByTestId('landing')).toBeVisible();
  });

  test('creating a family with a name navigates to /f/<id> with the title and welcome banner', async ({ page }) => {
    const name = 'משפחת בדיקת UI';
    await page.goto('/');
    await page.getByTestId('family-name-input').fill(name);
    await page.getByTestId('create-family').click();

    await expect(page).toHaveURL(/\/f\/[A-Za-z0-9]{12}$/);
    await expect(page.getByTestId('family-title')).toContainText(name);
    await expect(page.getByTestId('welcome-banner')).toBeVisible();
  });

  test('a new book comes with the gift recipe in קינוחים', async ({ page }) => {
    await page.goto('/');
    await page.getByTestId('family-name-input').fill('מתנה');
    await page.getByTestId('create-family').click();
    await expect(page).toHaveURL(/\/f\/[A-Za-z0-9]{12}$/);
    await expect(page.getByTestId('welcome-banner')).toContainText('מתכון מתנה');
    await expect(page.locator('#catNav button', { hasText: 'קינוחים (1)' })).toBeVisible();
    await page.locator('#searchInput').fill('תפוזים');
    await expect(cardFor(page, 'עוגת תפוזים אוורירית')).toBeVisible();
  });

  test('typing a name with the "משפחת" prefix is normalized in the title', async ({ page }) => {
    await page.goto('/');
    await page.getByTestId('family-name-input').fill('משפחת בדיקה');
    await page.getByTestId('create-family').click();
    await expect(page).toHaveURL(/\/f\/[A-Za-z0-9]{12}$/);
    const title = page.getByTestId('family-title');
    await expect(title).toContainText('של משפחת בדיקה');
    await expect(title).not.toContainText('משפחת משפחת');
  });

  test('title shows "ספר המתכונים של משפחת <surname>"', async ({ page }) => {
    await seedStorage(page, [['last_family', FID]]);
    await mockFamily(page, FID, { name: 'כהן-זרדי' });
    await page.goto(`/f/${FID}`);
    await expect(page.getByTestId('family-title')).toContainText('ספר המתכונים של משפחת כהן-זרדי');
  });

  test('a stored name already starting with "משפחת" is not doubled', async ({ page }) => {
    await mockFamily(page, FID, { name: 'משפחת לוי' });
    await page.goto(`/f/${FID}`);
    const title = page.getByTestId('family-title');
    await expect(title).toContainText('של משפחת לוי');
    await expect(title).not.toContainText('משפחת משפחת');
  });

  test('the legacy default name "המשפחה" is not prefixed', async ({ page }) => {
    await mockFamily(page, FID, { name: 'המשפחה' });
    await page.goto(`/f/${FID}`);
    const title = page.getByTestId('family-title');
    await expect(title).toContainText('ספר המתכונים של המשפחה');
    await expect(title).not.toContainText('משפחת');
  });

  test('last_family redirects / to /f/<that id>', async ({ page }) => {
    await seedStorage(page, [['last_family', FID]]);
    await mockFamily(page);
    await page.goto('/');
    await expect(page).toHaveURL(new RegExp(`/f/${FID}$`));
    await expect(page.getByTestId('landing')).toBeHidden();
  });

  test('joining with a full link opens that family', async ({ page }) => {
    await mockFamily(page, JOIN_FID);
    await page.goto('/');
    await page.getByTestId('join-input').fill(`https://x/f/${JOIN_FID}`);
    await page.getByTestId('join-open').click();
    await expect(page).toHaveURL(new RegExp(`/f/${JOIN_FID}$`));
  });

  test('joining with invalid input shows an error and stays on the landing page', async ({ page }) => {
    await page.goto('/');
    await page.getByTestId('join-input').fill('לא קישור תקין');
    await page.getByTestId('join-open').click();

    // The error testid is assumed here; the spec only requires an error to be shown.
    await expect(page.getByTestId('join-error')).toBeVisible();
    await expect(page.getByTestId('landing')).toBeVisible();
    await expect(page).toHaveURL(/\/$/);
  });
});

test.describe('family page', () => {
  test('unknown family (404) shows the not-found view', async ({ page }) => {
    await mockFamily(page, FID, { status: 404 });
    await page.goto(`/f/${FID}`);
    await expect(page.getByTestId('not-found')).toBeVisible();
  });

  test('legacy family_recipes are claimed and moved to the new family automatically', async ({ page }) => {
    const legacy = [
      makeRecipe('1', 'מתכון ישן א', { createdAt: '2024-01-01T10:00:00.000Z', _synced: true }),
      makeRecipe('2', 'מתכון ישן ב', { createdAt: '2024-01-02T10:00:00.000Z', _synced: true }),
      makeRecipe('3', 'מתכון ישן ג', { createdAt: '2024-01-03T10:00:00.000Z', _synced: true }),
    ];
    await seedStorage(page, [['family_recipes', JSON.stringify(legacy)]]);

    await page.route('**/api/legacy-claim', (route) => route.fulfill({ json: { id: LEGACY_FID } }));
    // The server copied the legacy recipes into the new family, so it returns them.
    await mockFamily(page, LEGACY_FID, {
      name: 'ספר ישן',
      recipes: legacy.map(({ _synced, ...r }) => r),
    });

    const claimRequest = page.waitForRequest(
      (req) => req.url().endsWith('/api/legacy-claim') && req.method() === 'POST',
    );

    await page.goto('/');
    await expect(page).toHaveURL(new RegExp(`/f/${LEGACY_FID}$`));

    const body = (await claimRequest).postDataJSON();
    expect(body.recipes.map((r) => r.id)).toEqual(['1', '2', '3']);

    const stored = await page.evaluate((fid) => {
      const raw = localStorage.getItem('recipes:' + fid);
      return {
        names: raw ? JSON.parse(raw).map((r) => r.name) : null,
        legacyLeft: localStorage.getItem('family_recipes'),
      };
    }, LEGACY_FID);
    // Order follows the sync's createdAt sort, so compare as a set.
    expect([...stored.names].sort()).toEqual(['מתכון ישן א', 'מתכון ישן ב', 'מתכון ישן ג']);
    expect(stored.legacyLeft).toBeNull();
  });

  test('delete asks for confirmation; cancel keeps the recipe; confirm then undo restores it', async ({ page }) => {
    const name = 'מתכון למחיקה';
    const recipes = [makeRecipe('d1', name), makeRecipe('d2', 'מתכון אחר')];
    await seedStorage(page, [
      ['last_family', FID],
      ['recipes:' + FID, JSON.stringify(recipes.map((r) => ({ ...r, _synced: true })))],
    ]);
    await mockFamily(page, FID, { recipes });
    await page.goto(`/f/${FID}`);
    // The home view lists no cards until a category is chosen or a search is typed.
    await page.locator('#searchInput').fill('מתכון');
    await expect(cardFor(page, name)).toBeVisible();

    await cardFor(page, name).getByTitle('מחק מתכון').click();
    const modal = page.getByTestId('confirm-delete-modal');
    await expect(modal).toBeVisible();
    await expect(modal).toContainText(name);

    await page.getByTestId('cancel-delete').click();
    await expect(modal).toBeHidden();
    await expect(cardFor(page, name)).toBeVisible();

    await cardFor(page, name).getByTitle('מחק מתכון').click();
    await page.getByTestId('confirm-delete').click();
    await expect(cardFor(page, name)).toHaveCount(0);
    await expect(page.getByTestId('undo-toast')).toBeVisible();

    await page.getByTestId('undo-delete').click();
    await expect(cardFor(page, name)).toBeVisible();
  });

  test('trash lists a deleted recipe and restore sends POST /restore with its id', async ({ page }) => {
    await seedStorage(page, [['last_family', FID]]);
    const trashed = makeRecipe('trash1', 'מתכון בסל', { deletedAt: '2026-11-20T10:00:00.000Z' });
    await mockFamily(page, FID, { trash: [trashed] });
    await page.goto(`/f/${FID}`);

    await page.getByTestId('open-trash').click();
    await expect(page.getByTestId('trash-modal')).toBeVisible();
    const item = page.getByTestId('trash-item').first();
    await expect(item).toContainText('מתכון בסל');

    const restoreRequest = page.waitForRequest(
      (req) => req.url().includes('/restore') && req.method() === 'POST',
    );
    await item.getByTestId('trash-restore').click();
    expect((await restoreRequest).postDataJSON()).toEqual({ id: 'trash1' });
  });

  test('backups list a snapshot and restore sends POST /backups/restore after confirm', async ({ page }) => {
    await seedStorage(page, [['last_family', FID]]);
    await mockFamily(page, FID, { backups: [{ date: '2026-12-01', count: 3 }] });
    await page.goto(`/f/${FID}`);

    await page.getByTestId('open-backups').click();
    await expect(page.getByTestId('backups-modal')).toBeVisible();
    const item = page.getByTestId('backup-item').first();
    await expect(item).toBeVisible();

    await item.getByTestId('backup-restore').click();
    const restoreRequest = page.waitForRequest(
      (req) => req.url().includes('/backups/restore') && req.method() === 'POST',
    );
    await page.getByTestId('backup-restore-confirm').click();
    expect((await restoreRequest).postDataJSON()).toEqual({ date: '2026-12-01' });
  });

  test('backup item shows the time and backup-now sends POST /backups with a toast', async ({ page }) => {
    await seedStorage(page, [['last_family', FID]]);
    await mockFamily(page, FID, { backups: [{ date: '2026-12-04', count: 42, createdAt: '2026-12-04T10:58:00.000Z' }] });
    await page.route(`**/api/f/${FID}/backups`, (route) => {
      if (route.request().method() === 'POST') return route.fulfill({ json: { date: '2026-12-04', count: 44, createdAt: '2026-12-04T11:00:00.000Z' } });
      return route.fulfill({ json: [{ date: '2026-12-04', count: 42, createdAt: '2026-12-04T10:58:00.000Z' }] });
    });
    await page.goto(`/f/${FID}`);

    await page.getByTestId('open-backups').click();
    await expect(page.getByTestId('backup-item').first()).toContainText(/04\/12\/2026 · \d{2}:\d{2}/);

    const post = page.waitForRequest((req) => req.url().endsWith('/backups') && req.method() === 'POST');
    await page.getByTestId('backup-now').click();
    await post;
    await expect(page.getByText('הגיבוי נשמר (44 מתכונים)')).toBeVisible();
  });

  test('share copies the family link when navigator.share is unavailable', async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'share', { value: undefined, configurable: true });
      window.__copied = null;
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: {
          writeText: async (text) => {
            window.__copied = text;
          },
        },
      });
    });
    await seedStorage(page, [['last_family', FID]]);
    await mockFamily(page);
    await page.goto(`/f/${FID}`);

    await page.getByTestId('share-family').click();
    await expect.poll(() => page.evaluate(() => window.__copied)).toMatch(new RegExp(`/f/${FID}$`));
  });
});
