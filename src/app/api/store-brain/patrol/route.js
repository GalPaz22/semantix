// The agents' own rounds (lib/store-brain/patrol.js).
//   Scheduler: POST with header X-Brain-Patrol: $BRAIN_PATROL_SECRET (or Vercel cron's
//   Authorization: Bearer $CRON_SECRET) → runs the stalest due job across stores.
//   Signed-in admin: GET ?dbName → recent rounds; POST {dbName, desk} → that desk's
//   round now (desk '_housekeeping' = expire + review only).
import { timingSafeEqual } from 'node:crypto';
import { getServerSession } from 'next-auth/next';
import { authOptions } from '../../auth/[...nextauth]/route';
import clientPromise from '/lib/mongodb.js';
import { resolveBrainStore } from '/lib/store-brain/access';
import { patrolTick, runPatrolDesk, housekeeping, listPatrols, PATROL_DESKS } from '/lib/store-brain/patrol';
import { PLATFORM } from '/lib/store-brain/action-kinds';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const same = (a, b) => !!a && !!b && a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
function fromScheduler(request) {
  const patrol = request.headers.get('x-brain-patrol');
  const bearer = (request.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  return same(patrol, process.env.BRAIN_PATROL_SECRET) || same(bearer, process.env.CRON_SECRET);
}

async function tick() {
  const out = await patrolTick(await clientPromise);
  return Response.json(out);
}

export async function GET(request) {
  if (fromScheduler(request)) return tick();
  const url = new URL(request.url);
  const store = await resolveBrainStore(await getServerSession(authOptions), url.searchParams.get('dbName'));
  if (store.error) return Response.json({ error: store.error }, { status: store.status });
  return Response.json({ dbName: store.dbName, desks: PATROL_DESKS, patrols: await listPatrols(store.client.db(store.dbName)) });
}

export async function POST(request) {
  if (fromScheduler(request)) return tick();
  const body = await request.json().catch(() => ({}));
  const store = await resolveBrainStore(await getServerSession(authOptions), body.dbName);
  if (store.error) return Response.json({ error: store.error }, { status: store.status });
  if (!store.isAdmin) return Response.json({ error: 'Admin only' }, { status: 403 });
  if (body.desk === '_housekeeping') return Response.json({ dbName: store.dbName, housekeeping: await housekeeping(store.client.db(store.dbName), store.usersDb, store.dbName) });
  if (!PATROL_DESKS.includes(body.desk)) return Response.json({ error: `desk must be one of ${PATROL_DESKS.join(', ')}` }, { status: 400 });
  // The infra desk is shared by every store: its round runs on the platform ledger.
  const dbName = body.desk === 'ops' ? PLATFORM : store.dbName;
  const report = await runPatrolDesk({ client: store.client, dbName, deskId: body.desk, by: 'patrol-now' });
  return Response.json({ dbName: store.dbName, report });
}
