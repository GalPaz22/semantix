// Home screen: the store's headline figures and one card per agent.
import { getServerSession } from 'next-auth/next';
import { authOptions } from '../../auth/[...nextauth]/route';
import { resolveBrainStore } from '/lib/store-brain/access';
import { runStoreTool } from '/lib/store-brain/registry';
import { cached } from '/lib/store-brain/cache';
import { agentCards } from '/lib/store-brain/insights';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function GET(request) {
  const url = new URL(request.url);
  const store = await resolveBrainStore(await getServerSession(authOptions), url.searchParams.get('dbName'));
  if (store.error) return Response.json({ error: store.error }, { status: store.status });
  const days = Math.min(365, Math.max(1, Number(url.searchParams.get('days')) || 7));
  try {
    const db = store.client.db(store.dbName);
    const ctx = { usersDb: store.usersDb, dbName: store.dbName };
    const read = (tool, args) => cached(`${store.dbName}:${tool}:${JSON.stringify(args)}`, () => runStoreTool(db, tool, args, ctx));
    // Meta and Flashy are outside accounts: never let them hold up or break the home screen.
    const outside = (tool, args) => Promise.race([read(tool, args), new Promise((r) => setTimeout(() => r(null), 12000))]).catch(() => null);
    const [snapshot, journey, campaigns, categories, profiles, meta, messaging, pending] = await Promise.all([
      cached(`${store.dbName}:store_snapshot:${days}`, () => runStoreTool(db, 'store_snapshot', { days })),
      read('journey', { days }), read('campaigns', { days, limit: 15 }), read('categories', { days, limit: 25 }), read('profiles', { days: 90 }),
      outside('meta_ads', { days: Math.min(90, days), limit: 25 }), outside('messaging', { days }),
      runStoreTool(db, 'actions', { status: 'pending', limit: 20 }, ctx).catch(() => []),
    ]);
    return Response.json({
      dbName: store.dbName, days, kpis: snapshot.kpis, daily: snapshot.layers?.orders?.daily || [],
      data_health: snapshot.data_health && { score: snapshot.data_health.score, grade: snapshot.data_health.grade },
      cards: agentCards({ snapshot, journey, campaigns, categories, profiles, meta, messaging }),
      pending_actions: pending.filter((a) => a.status === 'pending'),
      // What each agent is plugged into, for the lines on the command map.
      sources: {
        checks: Object.fromEntries((snapshot.data_health?.checks || []).map((c) => [c.key, c.status])),
        meta: meta == null ? 'unknown' : meta.error ? 'bad' : meta.connected ? 'ok' : 'missing',
        flashy: messaging == null ? 'unknown' : messaging.error ? 'bad' : messaging.connected ? 'ok' : 'missing',
      },
    });
  } catch (err) {
    console.error('[store-brain home]', err);
    return Response.json({ error: err.message }, { status: 500 });
  }
}
