// The zip of one release, for its own store only: ?store&slug&version + header
// X-Semantix-Update: <token>. The site checks the sha256 the update answer gave.
import clientPromise from '/lib/mongodb.js';
import { authChannel, openZip, checkIds } from '/lib/store-brain/plugins';

export const dynamic = 'force-dynamic';

export async function GET(request) {
  const url = new URL(request.url);
  const usersDb = (await clientPromise).db('users');
  let ids;
  try { ids = checkIds({ store: url.searchParams.get('store'), slug: url.searchParams.get('slug'), version: url.searchParams.get('version') }); } catch (err) { return Response.json({ error: err.message }, { status: 400 }); }
  const channel = await authChannel(usersDb, { ...ids, token: request.headers.get('x-semantix-update') }).catch(() => null);
  if (!channel) return Response.json({ error: 'unknown channel or token' }, { status: 401 });
  const zip = await openZip(usersDb, ids);
  if (!zip) return Response.json({ error: 'no such release' }, { status: 404 });
  return new Response(zip.buf, { headers: { 'Content-Type': 'application/zip', 'Content-Length': String(zip.buf.length), 'Content-Disposition': `attachment; filename="${ids.slug}-${ids.version}.zip"`, 'Cache-Control': 'no-store', 'X-Sha256': zip.release.sha256 } });
}
