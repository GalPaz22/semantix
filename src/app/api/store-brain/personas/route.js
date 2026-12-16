// Builds the store's buyer personas with the model and saves them for a week.
// Called by the profiles page when no plan is saved yet (or it is a week old),
// so no screen or agent ever waits on the model.
import { getServerSession } from 'next-auth/next';
import { authOptions } from '../../auth/[...nextauth]/route';
import { resolveBrainStore } from '/lib/store-brain/access';
import { runStoreTool } from '/lib/store-brain/registry';
import { forget } from '/lib/store-brain/cache';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function POST(request) {
  const url = new URL(request.url);
  const store = await resolveBrainStore(await getServerSession(authOptions), url.searchParams.get('dbName'));
  if (store.error) return Response.json({ error: store.error }, { status: store.status });
  try {
    const db = store.client.db(store.dbName);
    const p = await runStoreTool(db, 'profiles', { days: 90, generate: true, refresh: url.searchParams.get('refresh') === '1' });
    forget(`${store.dbName}:profiles:`);
    return Response.json({ dbName: store.dbName, status: p.personas_status, personas: p.avatars.length });
  } catch (err) {
    console.error('[store-brain personas]', err);
    return Response.json({ error: err.message }, { status: 502 });
  }
}
