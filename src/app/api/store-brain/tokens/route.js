import { getServerSession } from 'next-auth/next';
import { authOptions } from '../../auth/[...nextauth]/route';
import { resolveBrainStore } from '/lib/store-brain/access';
import { createToken, listTokens, revokeToken, cleanStores, SCOPES } from '/lib/store-brain/tokens';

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
  const scope = body.scope === undefined ? 'read' : body.scope;
  if (!SCOPES.includes(scope)) return Response.json({ error: `scope must be one of ${SCOPES.join(', ')}` }, { status: 400 });
  // Several stores in one token: admin only, and every store must be a real one.
  let dbNames = null;
  if (body.dbNames !== undefined) {
    if (!s.isAdmin) return Response.json({ error: 'Admin only' }, { status: 403 });
    try { dbNames = cleanStores(body.dbNames); } catch (err) { return Response.json({ error: err.message }, { status: 400 }); }
    if (!dbNames.length) return Response.json({ error: 'No stores' }, { status: 400 });
    const users = s.usersDb.collection('users');
    const unknown = [];
    for (const name of dbNames) if (!(await users.countDocuments({ $or: [{ dbName: name }, { 'credentials.dbName': name }] }, { limit: 1 }))) unknown.push(name);
    if (unknown.length) return Response.json({ error: `Unknown stores: ${unknown.join(', ')}` }, { status: 400 });
  }
  const created = await createToken(s.usersDb, { dbName: s.dbName, dbNames, scope, label: body.label, createdBy: s.email });
  return Response.json({ ...created, dbName: created.dbName || s.dbName });
}

export async function DELETE(request) {
  const body = await request.json().catch(() => ({}));
  const s = await store(request, body);
  if (s.error) return Response.json({ error: s.error }, { status: s.status });
  if (!body.id) return Response.json({ error: 'Missing id' }, { status: 400 });
  const revoked = await revokeToken(s.usersDb, { id: body.id, dbName: s.dbName });
  return Response.json({ revoked });
}
