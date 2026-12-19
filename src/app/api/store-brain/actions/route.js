// Actions the agents proposed: list them, approve (runs it now) or reject.
import { getServerSession } from 'next-auth/next';
import { authOptions } from '../../auth/[...nextauth]/route';
import { resolveBrainStore } from '/lib/store-brain/access';
import { listActions, approveAction, rejectAction, undoAction } from '/lib/store-brain/actions';
import { forget } from '/lib/store-brain/cache';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function GET(request) {
  const url = new URL(request.url);
  const store = await resolveBrainStore(await getServerSession(authOptions), url.searchParams.get('dbName'));
  if (store.error) return Response.json({ error: store.error }, { status: store.status });
  const db = store.client.db(store.dbName);
  return Response.json({ dbName: store.dbName, actions: await listActions(db, { status: url.searchParams.get('status') || undefined, mode: url.searchParams.get('mode') || undefined, limit: 50 }) });
}

export async function POST(request) {
  const body = await request.json().catch(() => ({}));
  const store = await resolveBrainStore(await getServerSession(authOptions), body.dbName);
  if (store.error) return Response.json({ error: store.error }, { status: store.status });
  if (typeof body.id !== 'string' || !['approve', 'reject', 'undo'].includes(body.decision)) return Response.json({ error: 'id and decision (approve | reject | undo) are required' }, { status: 400 });
  const db = store.client.db(store.dbName);
  try {
    const action = body.decision === 'approve' ? await approveAction(db, store.usersDb, store.dbName, body.id, store.email)
      : body.decision === 'undo' ? await undoAction(db, store.usersDb, store.dbName, body.id, { by: store.email, why: 'user' })
        : await rejectAction(db, body.id, store.email, store.usersDb);
    forget(`${store.dbName}:meta:`); forget(`${store.dbName}:meta_ads:`);
    return Response.json({ dbName: store.dbName, action });
  } catch (err) {
    return Response.json({ error: err.message }, { status: 409 });
  }
}
