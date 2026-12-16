// Shared by both MCP routes: token → store, JSON-RPC in, JSON-RPC out.
import clientPromise from '../mongodb.js';
import { handleMcpRequest } from './mcp.js';
import { resolveToken, touchToken } from './tokens.js';

const json = (body, status = 200, extra = {}) =>
  new Response(body == null ? null : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...extra } });

export const methodNotAllowed = () => json({ error: 'Use POST (MCP Streamable HTTP).' }, 405, { Allow: 'POST' });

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
  const { status, body } = await handleMcpRequest(payload, { db: client.db(access.dbName), dbName: access.dbName, usersDb, onCall: () => { calls++; } });
  if (calls) touchToken(usersDb, access.id, calls);
  return json(body, status);
}
