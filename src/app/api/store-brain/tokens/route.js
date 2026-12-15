import { getServerSession } from 'next-auth/next';
import { authOptions } from '../../auth/[...nextauth]/route';
import { resolveBrainStore } from '/lib/store-brain/access';
import { createToken, listTokens, revokeToken } from '/lib/store-brain/tokens';

export const dynamic = 'force-dynamic';

async function store(request, body) {
  const url = new URL(request.url);
  return resolveBrainStore(await getServerSession(authOptions), body?.dbName ?? url.searchParams.get('dbName'));
}

export async function GET(request) {
  const s = await store(request);
  if (s.error) return Response.json({ error: s.error }, { status: s.status });
  return Response.json({ dbName: s.dbName, tokens: await listTokens(s.usersDb, s.dbName) });
}

export async function POST(request) {
  const body = await request.json().catch(() => ({}));
  const s = await store(request, body);
  if (s.error) return Response.json({ error: s.error }, { status: s.status });
  const created = await createToken(s.usersDb, { dbName: s.dbName, label: body.label, createdBy: s.email });
  return Response.json({ dbName: s.dbName, ...created });
}

export async function DELETE(request) {
  const body = await request.json().catch(() => ({}));
  const s = await store(request, body);
  if (s.error) return Response.json({ error: s.error }, { status: s.status });
  if (!body.id) return Response.json({ error: 'Missing id' }, { status: 400 });
  const revoked = await revokeToken(s.usersDb, { id: body.id, dbName: s.dbName });
  return Response.json({ revoked });
}
