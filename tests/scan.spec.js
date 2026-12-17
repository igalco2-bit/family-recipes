import { test, expect } from '@playwright/test';

const FID = 'TestFamily01';
// 1x1 transparent PNG
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

const R1 = { name: 'עוגת גבינה', category: 'קינוחים', ingredients: 'לבסיס:\n200 גרם עוגיות', instructions: '1. מועכים\n2. אופים', notes: 'זמן הכנה: 30 דקות' };
const R2 = { name: 'סלט כרוב', category: 'סלטים', ingredients: 'כרוב', instructions: '1. קוצצים', notes: '' };

async function setup(page, scanHandler) {
  await page.route(`**/api/f/${FID}**`, (route) => {
    const req = route.request();
    const { pathname } = new URL(req.url());
    const isGet = req.method() === 'GET';
    if (pathname === `/api/f/${FID}`) return route.fulfill({ json: { id: FID, name: 'משפחת בדיקה' } });
    if (pathname.endsWith('/recipes') && isGet) return route.fulfill({ json: [] });
    if (pathname.endsWith('/trash') && isGet) return route.fulfill({ json: [] });
    if (pathname.endsWith('/backups') && isGet) return route.fulfill({ json: [] });
    return route.fulfill({ json: { ok: true } });
  });
  // registered later => takes precedence
  await page.route(`**/api/f/${FID}/scan`, scanHandler);
  await page.addInitScript((fid) => {
    localStorage.setItem('last_family', fid);
    localStorage.setItem('recipes:' + fid, '[]');
  }, FID);
  await page.goto('/f/' + FID);
  await page.evaluate(() => openAddModal());
  await expect(page.locator('#recipeModal')).toBeVisible();
}

const upload = (page) => page.getByTestId('scan-input').setInputFiles({ name: 'r.png', mimeType: 'image/png', buffer: PNG });

test('one recipe fills the form', async ({ page }) => {
  let posted;
  await setup(page, (route) => {
    posted = route.request().postDataJSON();
    return route.fulfill({ json: { recipes: [R1], photoUrl: '/api/f/' + FID + '/photo/AAAAAAAAAAAA' } });
  });
  await upload(page);
  await expect(page.locator('#name')).toHaveValue(R1.name);
  await expect(page.locator('#category')).toHaveValue('קינוחים');
  await expect(page.locator('#ingredients')).toHaveValue(R1.ingredients);
  await expect(page.locator('#instructions')).toHaveValue(R1.instructions);
  await expect(page.locator('#notes')).toHaveValue(R1.notes);
  await expect(page.locator('#extractStatus')).toContainText('המתכון חולץ מהתמונה');
  expect(posted.mediaType).toBe('image/jpeg');
  expect(posted.image).not.toContain('data:');
  // the saved photo becomes the source link
  await expect(page.locator('#videoUrl')).toHaveValue(/^http:\/\/localhost:\d+\/api\/f\/TestFamily01\/photo\/AAAAAAAAAAAA$/);
});

test('a source link the user already typed is kept', async ({ page }) => {
  await setup(page, (route) => route.fulfill({ json: { recipes: [R1], photoUrl: '/api/f/' + FID + '/photo/AAAAAAAAAAAA' } }));
  await page.locator('#videoUrl').fill('https://example.com/r');
  await upload(page);
  await expect(page.locator('#name')).toHaveValue(R1.name);
  await expect(page.locator('#videoUrl')).toHaveValue('https://example.com/r');
});

test('two recipes offer a choice', async ({ page }) => {
  await setup(page, (route) => route.fulfill({ json: { recipes: [R1, R2] } }));
  await upload(page);
  const choices = page.getByTestId('scan-choice');
  await expect(choices).toHaveCount(2);
  await choices.nth(1).click();
  await expect(page.locator('#name')).toHaveValue(R2.name);
  await expect(page.locator('#category')).toHaveValue('סלטים');
});

test('503 shows the not-configured message', async ({ page }) => {
  await setup(page, (route) => route.fulfill({ status: 503, json: { error: 'scan not configured' } }));
  await upload(page);
  await expect(page.locator('#extractStatus')).toContainText('לא הופעל');
});

test('no recipe found', async ({ page }) => {
  await setup(page, (route) => route.fulfill({ json: { recipes: [] } }));
  await upload(page);
  await expect(page.locator('#extractStatus')).toContainText('לא נמצא מתכון בתמונה');
});

test('add page offers photo, link and manual; edit page hides them', async ({ page }) => {
  await setup(page, (route) => route.fulfill({ json: { recipes: [] } }));
  await expect(page.getByTestId('scan-photo')).toBeVisible();
  await expect(page.locator('#importUrl')).toBeVisible();
  await expect(page.getByTestId('manual-hint')).toBeVisible();
  await expect(page.getByTestId('scan-main')).toHaveCount(0);
  await page.evaluate(() => { recipes = [{ id: 'r1', name: 'x', category: 'אחר' }]; openEditModal('r1'); });
  await expect(page.getByTestId('scan-photo')).toBeHidden();
  await expect(page.getByTestId('manual-hint')).toBeHidden();
});

test('news banner shows for a week and can be closed', async ({ page }) => {
  await setup(page, (route) => route.fulfill({ json: { recipes: [] } }));
  await page.evaluate(() => closeModal());
  const banner = page.getByTestId('news-banner');
  // after the week: hidden
  await page.evaluate(() => { localStorage.removeItem('news_scan_closed'); document.getElementById('newsBanner').classList.add('hidden'); initNews(Date.parse('2026-12-25T00:00:00Z')); });
  await expect(banner).toBeHidden();
  // during the week: shown, with the text
  await page.evaluate(() => initNews(Date.parse('2026-12-20T10:00:00Z')));
  await expect(banner).toBeVisible();
  await expect(banner).toContainText('חדש, ניתן להוסיף מתכון מצילום דף');
  // clicking opens the add page
  await page.getByTestId('news-open').click();
  await expect(page.getByTestId('scan-photo')).toBeVisible();
  await page.evaluate(() => closeModal());
  // closing hides it and remembers
  await page.getByTestId('news-close').click();
  await expect(banner).toBeHidden();
  await page.evaluate(() => initNews(Date.parse('2026-12-20T10:00:00Z')));
  await expect(banner).toBeHidden();
});
