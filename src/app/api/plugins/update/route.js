// Plugin update channel, called by the sites (semantix-updater.php in our plugins).
//   GET  ?store&slug&v=<installed>&wp&php&site  + header X-Semantix-Update: <token>
//        → { action: 'none' } or { action: 'update', version, sha256, size, downgrade }
//   POST same auth, JSON { version, wp, php, site, report: { from, to, ok, restored, error } }
//        → heartbeat + how the last update ended.
import clientPromise from '/lib/mongodb.js';
import { authChannel, checkFor, beat } from '/lib/store-brain/plugins';

export const dynamic = 'force-dynamic';

async function channelOf(request, url) {
  const usersDb = (await clientPromise).db('users');
  const store = url.searchParams.get('store'); const slug = url.searchParams.get('slug');
  const channel = await authChannel(usersDb, { store, slug, token: request.headers.get('x-semantix-update') }).catch(() => null);
  return { usersDb, channel };
}

export async function GET(request) {
  const url = new URL(request.url);
  const { usersDb, channel } = await channelOf(request, url);
  if (!channel) return Response.json({ error: 'unknown channel or token' }, { status: 401 });
  const q = url.searchParams;
  return Response.json(await checkFor(usersDb, channel, { version: q.get('v'), wp: q.get('wp'), php: q.get('php'), site: q.get('site') }));
}

export async function POST(request) {
  const url = new URL(request.url);
  const { usersDb, channel } = await channelOf(request, url);
  if (!channel) return Response.json({ error: 'unknown channel or token' }, { status: 401 });
  const body = await request.json().catch(() => ({}));
  await beat(usersDb, channel, body);
  return Response.json({ ok: true });
}
