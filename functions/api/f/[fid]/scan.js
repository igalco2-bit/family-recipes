// POST { image: <base64>, mediaType } -> { recipes: [...] } : reads recipe(s) from a photo with Claude vision.
// Plain fetch to the Messages API: Cloudflare Pages runs no npm install for this project, so no SDK package.
import { json, readBody, familyRoute, newFamilyId } from '../../../_lib.js';

export const CATEGORIES = ['עיקריות', 'תוספות', 'סלטים', 'מרקים', 'מאפים', 'קינוחים', 'אחר'];
const MEDIA_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const MAX_IMAGE_CHARS = 7_000_000;

const str = { type: 'string' };
export const SCHEMA = {
  type: 'object',
  properties: {
    recipes: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          name: str,
          category: { type: 'string', enum: CATEGORIES },
          ingredients: str,
          instructions: str,
          notes: str,
        },
        required: ['name', 'category', 'ingredients', 'instructions', 'notes'],
        additionalProperties: false,
      },
    },
  },
  required: ['recipes'],
  additionalProperties: false,
};

export const PROMPT = `The photo shows a printed or handwritten recipe (for example a Hebrew newspaper page). Transcribe every complete recipe visible in the photo exactly as printed. Do not invent, summarize or translate anything; keep the Hebrew text as is.
The page may have several columns, read right-to-left, and may contain more than one recipe - return each recipe separately.
Fields (all in Hebrew, as in the source):
- name: the recipe title.
- category: the best fit from the allowed list.
- ingredients: one ingredient per line. Keep sub-headings such as "לציפוי" or "למילוי ולקישוט" as their own line ending with ':'.
- instructions: numbered steps in the original wording, formatted "1. ...\\n2. ..." (one step per line).
- notes: preparation time, difficulty, make-ahead information and tips, one per line.
Fix obvious line breaks that split a sentence in the middle. If no recipe is visible, return {"recipes": []}.`;

// Keep only well-formed recipes with clean string fields.
export function sanitizeScan(obj) {
  const list = obj && Array.isArray(obj.recipes) ? obj.recipes : [];
  const s = v => (typeof v === 'string' ? v.trim().slice(0, 20000) : '');
  const out = [];
  for (const r of list) {
    if (!r || typeof r !== 'object') continue;
    const name = s(r.name);
    if (!name) continue;
    const category = CATEGORIES.includes(r.category) ? r.category : 'אחר';
    out.push({ name, category, ingredients: s(r.ingredients), instructions: s(r.instructions), notes: s(r.notes) });
  }
  return out;
}

// Keep the photo so the recipe can link to it as its source. -> "/api/f/<fid>/photo/<pid>"
export async function savePhoto(kv, fid, image, mediaType, now = new Date()) {
  const pid = newFamilyId();
  const bytes = Uint8Array.from(atob(image), c => c.charCodeAt(0));
  await kv.put(`ph:${fid}:${pid}`, bytes, { metadata: { type: mediaType, createdAt: now.toISOString() } });
  return `/api/f/${fid}/photo/${pid}`;
}

export const onRequest = familyRoute(async ({ request, env }, { kv, fid }) => {
  if (request.method !== 'POST') return json({ error: 'method not allowed' }, 405);
  const body = await readBody(request);
  const { image, mediaType } = body || {};
  if (!MEDIA_TYPES.includes(mediaType) || typeof image !== 'string' || !image || image.length > MAX_IMAGE_CHARS) {
    return json({ error: 'bad image' }, 400);
  }
  if (!env.ANTHROPIC_API_KEY) return json({ error: 'scan not configured' }, 503);

  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'x-api-key': env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify({
      model: 'claude-opus-5-5',
      max_tokens: 16000,
      output_config: { effort: 'low', format: { type: 'json_schema', schema: SCHEMA } },
      messages: [{ role: 'user', content: [
        { type: 'image', source: { type: 'base64', media_type: mediaType, data: image } },
        { type: 'text', text: PROMPT },
      ] }],
    }),
  });
  if (res.status === 401 || res.status === 403) return json({ error: 'scan not configured' }, 503);
  if (res.status === 429) return json({ error: 'rate limited' }, 429);
  if (!res.ok) return json({ error: 'scan failed' }, 502);
  const response = await res.json();
  if (response.stop_reason === 'refusal') return json({ error: 'refused' }, 422);
  const block = (response.content || []).find(b => b.type === 'text');
  let parsed;
  try { parsed = JSON.parse(block ? block.text : ''); } catch { return json({ error: 'bad model output' }, 502); }
  const recipes = sanitizeScan(parsed);
  let photoUrl = '';
  if (recipes.length) { try { photoUrl = await savePhoto(kv, fid, image, mediaType); } catch { photoUrl = ''; } }
  return json({ recipes, photoUrl });
});
