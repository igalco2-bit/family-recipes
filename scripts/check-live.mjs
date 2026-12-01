// Read-only check of the recipes stored on the live site.
// Usage: SITE_URL=https://<site> FAMILY_ID=<12 chars> npm run check:live
// Env: SITE_URL (required), FAMILY_CODE (sent as x-family-code if set).

import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const SITE = process.env.SITE_URL;
if (!SITE) {
  console.error('שימוש: SITE_URL=https://<site> npm run check:live');
  console.error('usage: SITE_URL=https://<site> npm run check:live');
  process.exit(2);
}

const headers = {};
if (process.env.FAMILY_CODE) headers['x-family-code'] = process.env.FAMILY_CODE;

let recipes;
try {
  const FAMILY_ID = process.env.FAMILY_ID;
  if (!FAMILY_ID) { console.error("usage: SITE_URL=https://<site> FAMILY_ID=<id> npm run check:live"); process.exit(2); }
  const res = await fetch(`${SITE}/api/f/${FAMILY_ID}/recipes`, { headers });
  if (!res.ok) {
    console.error(`Failed to fetch recipes: HTTP ${res.status}`);
    process.exit(1);
  }
  recipes = await res.json();
} catch (error) {
  console.error(`Failed to fetch recipes: ${error.message}`);
  process.exit(1);
}

if (!Array.isArray(recipes)) {
  console.error('Unexpected response: expected an array of recipes');
  process.exit(1);
}

// recipe-rules.js is a classic script that exposes its API via module.exports or a global.
const code = await readFile(new URL('../public/recipe-rules.js', import.meta.url), 'utf8');
const context = { module: { exports: {} }, globalThis: {} };
vm.runInNewContext(code, context, { filename: 'public/recipe-rules.js' });

const rules =
  (context.module.exports && context.module.exports.checkRecipe ? context.module.exports : null) ||
  context.RecipeRules ||
  context.globalThis.RecipeRules;

if (!rules || typeof rules.checkRecipe !== 'function') {
  console.error('recipe-rules.js did not expose checkRecipe');
  process.exit(1);
}

let errorCount = 0;
let warnCount = 0;

for (const recipe of recipes) {
  const issues = rules.checkRecipe(recipe, recipes);
  const errors = issues.filter((i) => i.level === 'error').length;
  const warns = issues.length - errors;
  errorCount += errors;
  warnCount += warns;

  const icon = errors ? '❌' : warns ? '⚠️' : '✅';
  console.log(`${icon} ${recipe.name || '(ללא שם)'}`);

  for (const issue of issues) {
    console.log(`    ${issue.code}: ${issue.msg}`);
    for (const line of (issue.lines ?? []).slice(0, 3)) {
      console.log(`        ${line}`);
    }
  }
}

console.log(`\n${recipes.length} recipes, ${errorCount} errors, ${warnCount} warnings`);
process.exitCode = errorCount ? 1 : 0;
