import { getServerSession } from 'next-auth/next';
import { authOptions } from '../../auth/[...nextauth]/route';
import { resolveBrainStore } from '/lib/store-brain/access';
import { runStoreTool } from '/lib/store-brain/registry';
import { cached } from '/lib/store-brain/cache';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function GET(request) {
  const url = new URL(request.url);
  const store = await resolveBrainStore(await getServerSession(authOptions), url.searchParams.get('dbName'));
  if (store.error) return Response.json({ error: store.error }, { status: store.status });
  const days = Number(url.searchParams.get('days')) || 7;
  try {
    const db = store.client.db(store.dbName);
    const [snapshot, categories] = await Promise.all([
      cached(`${store.dbName}:store_snapshot:${days}`, () => runStoreTool(db, 'store_snapshot', { days })),
      cached(`${store.dbName}:categories:${days}`, () => runStoreTool(db, 'categories', { days, limit: 12 })),
    ]);
    return Response.json({ dbName: store.dbName, ...snapshot, categories });
  } catch (err) {
    console.error('[store-brain snapshot]', err);
    return Response.json({ error: err.message }, { status: 500 });
  }
}
