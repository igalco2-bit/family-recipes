// GET /api/f/:fid/photo/:pid -> the recipe photo saved by /scan (the recipe's source link).
// No x-family-code check: the link is opened straight from the browser (no headers);
// the family id + random photo id in the URL are the secret, like the book link itself.
import { FAM_RE, getFamily } from '../../../../_lib.js';

export async function onRequestGet({ params, env }) {
  const { fid, pid } = params || {};
  if (!env.RECIPES || typeof fid !== 'string' || !FAM_RE.test(fid) || typeof pid !== 'string' || !FAM_RE.test(pid)) {
    return new Response('not found', { status: 404 });
  }
  if (!(await getFamily(env, fid))) return new Response('not found', { status: 404 });
  const { value, metadata } = await env.RECIPES.getWithMetadata(`ph:${fid}:${pid}`, 'arrayBuffer');
  if (!value) return new Response('not found', { status: 404 });
  return new Response(value, {
    headers: {
      'content-type': (metadata && metadata.type) || 'image/jpeg',
      'cache-control': 'private, max-age=31536000, immutable',
    },
  });
}
