import { test, expect } from '@playwright/test';

// Import from a link: a site whose JSON-LD has ingredient names only (no amounts) and
// steps joined by "</br>"; the amounts are in the page's own list (as on foodsdictionary.co.il).
const FID = 'TestFamily01';

const PAGE = `<!doctype html><html><head><title>עוגיות</title>
<script type="application/ld+json">{"@context":"http://schema.org","@type":"Recipe","name":"עוגיות שיבולת שועל",
"recipeIngredient":["שיבולת שועל","קמח חיטה מלא","ביצה שלמה - טריה","תמצית וניל"],
"recipeInstructions":"1. מחממים תנור ל-180 מעלות.</br>2. מערבבים הכל.</br>3. אופים רבע שעה."}</script>
</head><body>
<ul><li><a href="/">בית</a></li><li><a href="/r">מתכונים</a></li></ul>
<h3>מצרכים למתכון</h3>
<ul class="list-group">
<li><bdi><a title="שיבולת שועל">שיבולת שועל</a></bdi>&nbsp;-&nbsp;<span><b>1</b> <mark>כוס</mark> - <span>סה"כ</span> (125 גרם)</span><div class="product-remark">קוואקר</div></li>
<li><bdi><a title="קמח חיטה מלא">קמח מלא</a></bdi>&nbsp;-&nbsp;<span><b>1/2</b> <mark>כוס</mark></span></li>
<li><bdi><a title="ביצה שלמה - טריה">ביצים</a></bdi>&nbsp;-&nbsp;<span><b>2</b> <mark>יחידות</mark><span title="Large">L</span></span></li>
<li><bdi><a title="תמצית וניל">תמצית וניל</a></bdi>&nbsp;-&nbsp;<span><mark>כפית</mark></span></li>
</ul></body></html>`;

test('link import keeps the amounts from the page list', async ({ page }) => {
  await page.route(`**/api/f/${FID}**`, (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname === `/api/f/${FID}`) return route.fulfill({ json: { id: FID, name: 'בדיקה' } });
    if (route.request().method() === 'GET') return route.fulfill({ json: [] });
    return route.fulfill({ json: { ok: true } });
  });
  await page.route('**/api/fetch-recipe**', (route) => route.fulfill({ contentType: 'text/html; charset=utf-8', body: PAGE }));
  await page.addInitScript((fid) => localStorage.setItem('recipes:' + fid, '[]'), FID);
  await page.goto('/f/' + FID);
  await page.evaluate(() => openAddModal());
  await page.locator('#importUrl').fill('https://www.example.co.il/Recipes/1');
  await page.locator('#extractBtn').click();
  await expect(page.locator('#extractStatus')).toContainText('חולצו 4 רכיבים ו-3 שלבים');
  await expect(page.locator('#ingredients')).toHaveValue([
    'שיבולת שועל - 1 כוס (125 גרם) – קוואקר',
    'קמח מלא - 1/2 כוס',
    'ביצים - 2 יחידות L',
    'תמצית וניל - כפית',
  ].join('\n'));
  await expect(page.locator('#instructions')).toHaveValue('1. מחממים תנור ל-180 מעלות.\n2. מערבבים הכל.\n3. אופים רבע שעה.');
});
