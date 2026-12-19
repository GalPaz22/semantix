// Upload a plugin zip (tenant-studio scripts/publish-plugin.mjs) and read the channel
// status. Upload: POST multipart (zip, store, slug, token_hash, notes, release?) with
// header X-Brain-Patrol: $BRAIN_PATROL_SECRET, or a signed-in admin.
// release=1 also points the store at the new version through act (plugin_release),
// so the store's platform autonomy, the ledger, the watch and undo all apply.
import { timingSafeEqual } from 'node:crypto';
import { getServerSession } from 'next-auth/next';
import { authOptions } from '../../auth/[...nextauth]/route';
import clientPromise from '/lib/mongodb.js';
import { publishRelease, pluginStatus } from '/lib/store-brain/plugins';
import { act } from '/lib/store-brain/actions';
import { PLATFORM } from '/lib/store-brain/action-kinds';
import { isAdminSession } from '/lib/store-brain/access';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const same = (a, b) => !!a && !!b && a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
async function allowed(request) {
  if (same(request.headers.get('x-brain-patrol'), process.env.BRAIN_PATROL_SECRET)) return 'publish-script';
  const session = await getServerSession(authOptions);
  return isAdminSession(session) ? session.user.email : null;
}

export async function GET(request) {
  if (!(await allowed(request))) return Response.json({ error: 'Admin only' }, { status: 403 });
  const usersDb = (await clientPromise).db('users');
  return Response.json(await pluginStatus(usersDb, { store: new URL(request.url).searchParams.get('store') || undefined }));
}

export async function POST(request) {
  const by = await allowed(request);
  if (!by) return Response.json({ error: 'Admin only' }, { status: 403 });
  const form = await request.formData().catch(() => null);
  const file = form?.get('zip');
  if (!file || typeof file.arrayBuffer !== 'function') return Response.json({ error: 'zip file is required' }, { status: 400 });
  const usersDb = (await clientPromise).db('users');
  try {
    const store = String(form.get('store') || ''); const slug = String(form.get('slug') || '');
    const out = await publishRelease(usersDb, { store, slug, buf: Buffer.from(await file.arrayBuffer()), tokenHash: String(form.get('token_hash') || ''), notes: form.get('notes'), by });
    if (String(form.get('release') || '') === '1') {
      out.release = await act(usersDb, { usersDb, dbName: PLATFORM, by, platformOk: true }, {
        kind: 'plugin_release', target_store: store, plugin: slug, version: out.version,
        reason: String(form.get('notes') || `New build ${out.version} uploaded`), expected: 'The site installs it within 10 minutes and keeps working',
      });
    }
    return Response.json(out);
  } catch (err) {
    return Response.json({ error: err.message }, { status: 400 });
  }
}
