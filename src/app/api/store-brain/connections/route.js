// The store's outside accounts (Meta Ads, Flashy): status, save + test, remove.
// Secrets go in once and never come back out; GET returns only a hint.
import { getServerSession } from 'next-auth/next';
import { authOptions } from '../../auth/[...nextauth]/route';
import { resolveBrainStore } from '/lib/store-brain/access';
import { listConnections, saveConnection, removeConnection, recordCheck, openConnection, CONNECTION_KINDS } from '/lib/store-brain/connections';
import { accountInfo } from '/lib/store-brain/connectors/meta';
import { account as flashyAccount } from '/lib/store-brain/connectors/flashy';
import { forget } from '/lib/store-brain/cache';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

async function check(store, kind) {
  const conn = await openConnection(store.usersDb, store.dbName, kind);
  if (!conn) return;
  try {
    const account = kind === 'meta' ? await accountInfo(conn) : await flashyAccount(conn);
    await recordCheck(store.usersDb, store.dbName, kind, { account });
  } catch (err) {
    await recordCheck(store.usersDb, store.dbName, kind, { error: err.message });
  }
}

export async function GET(request) {
  const url = new URL(request.url);
  const store = await resolveBrainStore(await getServerSession(authOptions), url.searchParams.get('dbName'));
  if (store.error) return Response.json({ error: store.error }, { status: store.status });
  return Response.json({ dbName: store.dbName, connections: await listConnections(store.usersDb, store.dbName), kinds: CONNECTION_KINDS });
}

export async function PUT(request) {
  const body = await request.json().catch(() => ({}));
  const store = await resolveBrainStore(await getServerSession(authOptions), body.dbName);
  if (store.error) return Response.json({ error: store.error }, { status: store.status });
  try {
    await saveConnection(store.usersDb, store.dbName, body.kind, { secret: body.secret, config: body.config || {} }, store.email);
    await check(store, body.kind);
    forget(`${store.dbName}:`);
    return Response.json({ dbName: store.dbName, connections: await listConnections(store.usersDb, store.dbName) });
  } catch (err) {
    return Response.json({ error: err.message }, { status: 400 });
  }
}

export async function DELETE(request) {
  const body = await request.json().catch(() => ({}));
  const store = await resolveBrainStore(await getServerSession(authOptions), body.dbName);
  if (store.error) return Response.json({ error: store.error }, { status: store.status });
  if (!CONNECTION_KINDS[body.kind]) return Response.json({ error: 'Unknown connection' }, { status: 400 });
  await removeConnection(store.usersDb, store.dbName, body.kind);
  forget(`${store.dbName}:`);
  return Response.json({ dbName: store.dbName, connections: await listConnections(store.usersDb, store.dbName) });
}
