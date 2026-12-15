// MCP endpoint (Streamable HTTP, stateless). Authorization: Bearer smx_mcp_… — the
// token decides the store; nothing in the request can point it at another one.
import clientPromise from '/lib/mongodb';
import { handleMcpRequest } from '/lib/store-brain/mcp';
import { bearerFrom, resolveToken, touchToken } from '/lib/store-brain/tokens';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const json = (body, status = 200, extra = {}) =>
  new Response(body == null ? null : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...extra } });

export async function handleMcpHttp(request, token) {
  const client = await clientPromise;
  const usersDb = client.db('users');
  const access = await resolveToken(usersDb, token);
  if (!access) {
    return json({ jsonrpc: '2.0', id: null, error: { code: -32001, message: 'Invalid or revoked MCP token' } }, 401, { 'WWW-Authenticate': 'Bearer realm="semantix-store-brain"' });
  }
  let payload;
  try { payload = await request.json(); } catch { return json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }, 400); }
  let calls = 0;
  const { status, body } = await handleMcpRequest(payload, { db: client.db(access.dbName), dbName: access.dbName, onCall: () => { calls++; } });
  if (calls) touchToken(usersDb, access.id, calls);
  return json(body, status);
}

export async function POST(request) {
  return handleMcpHttp(request, bearerFrom(request));
}

// No server-initiated stream: the spec lets a server answer GET with 405.
export async function GET() {
  return json({ error: 'Use POST (MCP Streamable HTTP).' }, 405, { Allow: 'POST' });
}

export async function DELETE() {
  return json(null, 405, { Allow: 'POST' });
}
