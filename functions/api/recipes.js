// Old single-family endpoint, replaced by /api/f/:fid/recipes in v13.
import { json } from '../_lib.js';

export async function onRequest() {
  return json({ error: 'moved' }, 410);
}
