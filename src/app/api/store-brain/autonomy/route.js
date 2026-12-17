// How free the store's agents are: per area auto / approve / off, daily cap, pause,
// daily rounds (patrol) and the test recipient for newsletter tests.
import { getServerSession } from 'next-auth/next';
import { authOptions } from '../../auth/[...nextauth]/route';
import { resolveBrainStore } from '/lib/store-brain/access';
import { getPolicy, setPolicy, MODES } from '/lib/store-brain/autonomy';
import { AREAS, ACTION_KINDS } from '/lib/store-brain/action-kinds';
import { messagingConfigured } from '/lib/store-brain/act/campaigns';

export const dynamic = 'force-dynamic';

const describe = (policy, dbName) => ({
  dbName, policy, modes: MODES, messaging_connected: messagingConfigured(),
  areas: Object.entries(AREAS).map(([id, a]) => ({ id, ...a, mode: policy.areas[id], kinds: Object.entries(ACTION_KINDS).filter(([, k]) => k.area === id).map(([kind, k]) => ({ kind, title: k.title })) })),
});

export async function GET(request) {
  const url = new URL(request.url);
  const store = await resolveBrainStore(await getServerSession(authOptions), url.searchParams.get('dbName'));
  if (store.error) return Response.json({ error: store.error }, { status: store.status });
  return Response.json(describe(await getPolicy(store.usersDb, store.dbName), store.dbName));
}

export async function POST(request) {
  const body = await request.json().catch(() => ({}));
  const store = await resolveBrainStore(await getServerSession(authOptions), body.dbName);
  if (store.error) return Response.json({ error: store.error }, { status: store.status });
  try {
    const policy = await setPolicy(store.usersDb, store.dbName, body, store.email);
    return Response.json(describe(policy, store.dbName));
  } catch (err) {
    return Response.json({ error: err.message }, { status: 400 });
  }
}
