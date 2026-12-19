// How free the store's agents are: per area auto / approve / off, daily cap, pause,
// daily rounds (patrol) and the test recipient for newsletter tests.
import { getServerSession } from 'next-auth/next';
import { authOptions } from '../../auth/[...nextauth]/route';
import { resolveBrainStore } from '/lib/store-brain/access';
import { getPolicy, setPolicy, MODES } from '/lib/store-brain/autonomy';
import { AREAS, ACTION_KINDS, PLATFORM } from '/lib/store-brain/action-kinds';
import { messagingConfigured } from '/lib/store-brain/act/campaigns';

export const dynamic = 'force-dynamic';

// Platform areas (Render, Cloudflare) are one policy for every store: only the
// admin sees and sets them, and they read from the '__platform__' policy.
const describe = (policy, dbName, platform = null) => ({
  dbName, policy, modes: MODES, messaging_connected: messagingConfigured(),
  areas: Object.entries(AREAS).filter(([, a]) => !a.platform || platform).map(([id, a]) => ({
    id, ...a, mode: a.platform ? platform.areas[id] : policy.areas[id],
    kinds: Object.entries(ACTION_KINDS).filter(([, k]) => k.area === id).map(([kind, k]) => ({ kind, title: k.title })),
  })),
  ...(platform ? { platform: { patrol: platform.patrol, paused: platform.paused } } : {}),
});
const platformOf = (store) => (store.isAdmin ? getPolicy(store.usersDb, PLATFORM) : null);

export async function GET(request) {
  const url = new URL(request.url);
  const store = await resolveBrainStore(await getServerSession(authOptions), url.searchParams.get('dbName'));
  if (store.error) return Response.json({ error: store.error }, { status: store.status });
  return Response.json(describe(await getPolicy(store.usersDb, store.dbName), store.dbName, await platformOf(store)));
}

export async function POST(request) {
  const body = await request.json().catch(() => ({}));
  const store = await resolveBrainStore(await getServerSession(authOptions), body.dbName);
  if (store.error) return Response.json({ error: store.error }, { status: store.status });
  try {
    const own = {}; const shared = {};
    for (const [k, v] of Object.entries(body.areas || {})) (AREAS[k]?.platform ? shared : own)[k] = v;
    if ((Object.keys(shared).length || body.platform) && !store.isAdmin) return Response.json({ error: 'Admin only' }, { status: 403 });
    if (Object.keys(shared).length || body.platform) {
      await setPolicy(store.usersDb, PLATFORM, { areas: shared, ...(body.platform || {}) }, store.email);
    }
    const { platform: _p, ...rest } = body;
    const policy = await setPolicy(store.usersDb, store.dbName, { ...rest, areas: own }, store.email);
    return Response.json(describe(policy, store.dbName, await platformOf(store)));
  } catch (err) {
    return Response.json({ error: err.message }, { status: 400 });
  }
}
