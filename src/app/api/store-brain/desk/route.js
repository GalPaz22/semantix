// The data behind one desk's screen: its screen tools, run in parallel.
import { getServerSession } from 'next-auth/next';
import { authOptions } from '../../auth/[...nextauth]/route';
import { resolveBrainStore } from '/lib/store-brain/access';
import { deskById } from '/lib/store-brain/desks';
import { loadScreen } from '/lib/store-brain/screen';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function GET(request) {
  const url = new URL(request.url);
  const store = await resolveBrainStore(await getServerSession(authOptions), url.searchParams.get('dbName'));
  if (store.error) return Response.json({ error: store.error }, { status: store.status });
  const desk = deskById(url.searchParams.get('desk') || 'home');
  if (!desk) return Response.json({ error: 'Unknown desk' }, { status: 400 });
  const days = Math.min(365, Math.max(1, Number(url.searchParams.get('days')) || 7));
  try {
    const db = store.client.db(store.dbName);
    const screen = url.searchParams.get('screen');
    const tools = screen && desk.screens?.[screen];
    const data = await loadScreen(db, store.dbName, tools ? { ...desk, screen: tools } : desk, days, { usersDb: store.usersDb, by: store.email });
    return Response.json({ dbName: store.dbName, desk: desk.id, days, data });
  } catch (err) {
    console.error('[store-brain desk]', err);
    return Response.json({ error: err.message }, { status: 500 });
  }
}
