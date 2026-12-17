# Spec: a private cookbook per family (v13)

Every family gets its own book under a secret link `/f/<familyId>`. Anyone with the link can read and add recipes in that book only. Also new: delete confirmation, undo after delete, a trash (30 days) and automatic daily backups (14 days).

Hosting: Cloudflare Pages + Pages Functions + KV (binding `RECIPES`). Static files live in `public/`, functions in `functions/`.

## IDs
- `familyId`: 12 characters `[A-Za-z0-9]`, from `crypto.getRandomValues`. Regex `FAM_RE = /^[A-Za-z0-9]{12}$/`.
- `recipeId`: as today, `ID_RE = /^[\w-]{1,64}$/`.

## KV keys
| key | value |
|---|---|
| `fam:<fid>` | `{ id, name, createdAt }` |
| `r:<fid>:<rid>` | the recipe (FIELDS as today + `id`, plus optional `deletedAt` ISO for soft delete) |
| `bk:<fid>:<YYYY-MM-DD>` | `{ date, createdAt, recipes: [...] }` (non-deleted recipes only, UTC date) |
| `ph:<fid>:<pid>` | a recipe photo (JPEG bytes, metadata `{type, createdAt}`), saved by `/scan` when it finds a recipe |
| `cfg:legacy` | `{ familyId, migratedAt }`, set once by the legacy migration |
| `<rid>` (no colon) | **legacy** recipes from before v13. Read only by legacy-claim and never written. |

## API (JSON; `cache-control: no-store`)
The optional global `env.FAMILY_CODE` check (header `x-family-code`) stays on every route, as today.

| Method & path | Behaviour |
|---|---|
| `POST /api/families` body `{name}` | `name` trimmed, 1–60 chars, else 400. Creates `fam:<newId>` and the gift recipe `r:<newId>:gift-orange-cake` (see "Gift recipe"). Returns **201** `{id, name}`. |
| `GET /api/f/:fid` | 400 on a bad fid. 404 if `fam:<fid>` is missing. Otherwise `{id, name, createdAt}`. |
| `GET /api/f/:fid/recipes` | 404 if no family. Returns an array of recipes **without** `deletedAt`. |
| `PUT /api/f/:fid/recipes` body = recipe | Validation as today (400). Runs `ensureDailyBackup`, then writes `r:<fid>:<id>`. The cleaned FIELDS only, so `deletedAt` is cleared by the write. → `{ok:true}` |
| `DELETE /api/f/:fid/recipes?id=` | 400 on a bad id, 404 if no such recipe. `ensureDailyBackup`, then **soft delete**: sets `deletedAt` to now. → `{ok:true}` |
| `GET /api/f/:fid/trash` | Recipes with `deletedAt` within 30 days, newest deletedAt first. Older ones are hard-deleted lazily here. |
| `POST /api/f/:fid/restore` body `{id}` | 404 if missing or not deleted. Otherwise `ensureDailyBackup` and remove `deletedAt`. → `{ok:true}` |
| `GET /api/f/:fid/backups` | `[{date, count, createdAt}]`, newest first. |
| `POST /api/f/:fid/backups` | Manual backup: writes/overwrites today's snapshot `bk:<fid>:<YYYY-MM-DD UTC>` with the current non-deleted recipes, prunes to the newest 14. → `{date, count, createdAt}` |
| `GET /api/f/:fid/backups/:date` | The full snapshot, or 404. `date` must match `^\d{4}-\d{2}-\d{2}$`. |
| `POST /api/f/:fid/backups/restore` body `{date}` | `ensureDailyBackup` first. Every recipe in the snapshot is written (deletedAt cleared). Current recipes that are not in the snapshot are **soft-deleted**, so they can be recovered from the trash. → `{restored, removed}` |
| `POST /api/legacy-claim` body `{name?, recipes:[{id, createdAt}]}` | Explained below. → `{id}`, or 404 / 410. |
| `/api/recipes` (any method) | **410** `{error:'moved'}`, the old endpoint. |
| `GET /api/fetch-recipe` | Unchanged. |
| `POST /api/f/:fid/scan` body `{image, mediaType}` | Reads recipe(s) from a photo with Claude (needs `ANTHROPIC_API_KEY`, else 503). When it finds a recipe it also saves the photo → `{recipes, photoUrl}`; the page puts `photoUrl` in the recipe's source link (`videoUrl`). |
| `GET /api/f/:fid/photo/:pid` | The saved photo, or 404. **No `x-family-code` check**: it is opened as a plain link; the family id + random 12-char photo id are the secret. |

Every `/api/f/:fid/...` route returns 404 `{error:'family not found'}` when `fam:<fid>` is missing. A random fid can never create data.

### ensureDailyBackup(env, fid)
If `bk:<fid>:<today UTC>` is missing, write a snapshot of the current non-deleted recipes. Then keep only the 14 newest `bk:<fid>:*` keys and delete the rest. It runs before every mutating operation, so there is at most one extra KV write per family per day.

### Legacy claim (automatic move of the original family)
- The deadline is `LEGACY_UNTIL = '2027-02-01T00:00:00Z'`. After that date the route returns 410.
- The proof is valid when at least `min(3, number of legacy recipes)` of the given `{id, createdAt}` pairs match exactly.
- **If `cfg:legacy` is missing:** collect the legacy keys (keys with no `:`) and check the proof against them. If it is valid:
  1. create a family (name = body.name, or `ספר המתכונים המשפחתי`);
  2. copy every legacy recipe to `r:<fid>:<rid>`;
  3. write `cfg:legacy = {familyId, migratedAt}`;
  4. return `{id}`.
- **If `cfg:legacy` exists:** check the proof against `r:<familyId>:<rid>`, which still works after deletes because `createdAt` is kept. If valid, return `{id}`.
- In every other case → 404 `{error:'no match'}`. Legacy keys are never deleted.

## Static routing
`public/_redirects` holds `/f/*  /index.html  200`, so `/f/<fid>` serves the app. The manifest's `start_url` stays `/`.

## Client (`public/index.html`)
### Modes
- **Root `/`:**
  1. If `localStorage.last_family` matches FAM_RE → `location.replace('/f/'+id)`.
  2. Otherwise, if the old `localStorage.family_recipes` holds at least one recipe with `_synced` → POST `/api/legacy-claim` with up to 30 `{id, createdAt}`. On `{id}`:
     - copy the old arrays to `recipes:<id>` (and `family_recipes_deleted` to `deleted:<id>`);
     - set `last_family`;
     - remove the old keys;
     - `location.replace('/f/'+id)`.
  3. Otherwise show the **landing page** `#landing` (data-testid `landing`). The recipe UI is hidden. It contains:
     - a short explanation;
     - an input `#familyName` (data-testid `family-name-input`, placeholder `למשל: משפחת כהן`) and a button `צרו ספר מתכונים` (data-testid `create-family`). It calls POST `/api/families`, then sets `last_family` and `sessionStorage.just_created=1`, and navigates to `/f/<id>`;
     - a second input `#joinLink` (data-testid `join-input`) with a button `פתחו` (data-testid `join-open`). It accepts a full link or a bare id, extracts the 12-char id and navigates; an invalid value shows an error.
- **Family `/f/<fid>`:**
  - A bad fid shows `#notFound` (data-testid `not-found`) with a link to `/`.
  - Otherwise `const FAMILY = fid`, `API = '/api/f/'+fid`, and `localStorage.last_family = fid`.
  - GET `/api/f/<fid>` for the name (cached in `family_name:<fid>`). A 404 shows `#notFound`, removes `last_family`, and removes the `recipes:<fid>` and `deleted:<fid>` caches.
  - Header title: `📖 ספר המתכונים של משפחת <name>` (stored `name` is the surname only; server strips a leading `משפחת`; client `familyLabel(name)` adds it, never doubling, and leaves the legacy default `המשפחה` as is), with the element data-testid `family-title`.

### Storage (per family)
`recipes:<fid>`, `deleted:<fid>` (pending deletes to send), `family_name:<fid>`, `last_family`. `family_code` stays global. syncRecipes works as today, using these keys and the `API` base (`API` GET/PUT, DELETE `API+'/recipes?id='`).

### Share
A header button `🔗 שיתוף` (data-testid `share-family`) uses `navigator.share({title, text, url: location.origin+'/f/'+fid})` when it exists, otherwise copies the link to the clipboard. Either way it shows a toast (`הקישור הועתק` when copied). When `sessionStorage.just_created` is set, a one-time banner (data-testid `welcome-banner`) says the book was created and to share the link, with the share button inside.

### Delete with confirmation
The 🗑️ button opens a modal `#confirmDelete` (data-testid `confirm-delete-modal`) that shows the recipe name, a red `מחיקה` button (data-testid `confirm-delete`) and `ביטול` (data-testid `cancel-delete`). There is no `window.confirm` any more.

### Undo
After a confirmed delete the recipe disappears locally, and the delete is queued and sent as today. A toast (data-testid `undo-toast`) shows `המתכון "<name>" נמחק` with a button `ביטול` (data-testid `undo-delete`) for 10 seconds. Undo puts the recipe back locally:
- if the delete is still in `deleted:<fid>`, remove it from the queue;
- otherwise POST `API+'/restore'` `{id}`.
Then re-render.

### Trash
A footer link/button `🗑️ סל מחזור` (data-testid `open-trash`) opens a modal (data-testid `trash-modal`) that lists GET `/trash`:
- each row (data-testid `trash-item`) has the name, the deleted date and `שחזור` (data-testid `trash-restore`), which POSTs restore and re-syncs;
- an empty state shows `סל המחזור ריק`;
- a note says `מתכונים נמחקים לצמיתות אחרי 30 יום`.

### Backups
A footer button `💾 גיבויים` (data-testid `open-backups`) opens a modal (data-testid `backups-modal`) that lists GET `/backups`:
- a button `💾 שמור גיבוי עכשיו` (data-testid `backup-now`) at the top POSTs `/backups`, toasts `הגיבוי נשמר (N מתכונים)` and reloads the list;
- each row (data-testid `backup-item`) shows the date (dd/mm/yyyy), the local time HH:MM from `createdAt` (e.g. `04/12/2026 · 10:58`) and the count;
- `הורדה` (data-testid `backup-download`) fetches `/backups/<date>` and downloads `recipes-<date>.json` via a Blob URL;
- `שחזור` (data-testid `backup-restore`) asks to confirm in an in-modal confirm step (data-testid `backup-restore-confirm`). It then POSTs `/backups/restore`, toasts `שוחזר`, and syncs (clear the local cache first, so the server state wins).
- A note says `גיבוי נשמר אוטומטית פעם ביום – בפעם הראשונה שהספר נפתח או משתנה באותו יום. נשמרים 14 הגיבויים האחרונים.`
- Server: `ensureDailyBackup` runs on the first GET of recipes each UTC day (via `ctx.waitUntil` when available; errors are ignored) and before every mutation, so the day's snapshot normally holds the state when the book was first opened. Snapshot writing lives in `writeBackup` (`_lib.js`), also used by the manual POST.

### Version
`גרסה 13.0 – ספר פרטי לכל משפחה, סל מחזור וגיבויים`

## Gift recipe

Every NEW book (`POST /api/families`) also gets one example recipe, `gift-orange-cake` (עוגת תפוזים אוורירית, category `קינוחים`), built by `giftRecipe()` in `functions/_gift.js`. Families claimed via `legacy-claim` do not get it. The welcome banner mentions it; the user may edit or delete it like any recipe.
