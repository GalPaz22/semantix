// MCP access tokens: one store each, shown once, stored only as a SHA-256 hash.
// Separate from the plugin API key, which sits in the store's public HTML.
import { createHash, randomBytes } from 'node:crypto';

export const TOKEN_COLLECTION = 'mcp_tokens';
const PREFIX = 'smx_mcp_';

export const hashToken = (token) => createHash('sha256').update(String(token)).digest('hex');

export async function createToken(usersDb, { dbName, label, createdBy }) {
  if (!dbName) throw new Error('dbName is required');
  const token = PREFIX + randomBytes(24).toString('base64url');
  const doc = {
    hash: hashToken(token),
    hint: token.slice(-4),
    dbName,
    label: String(label || 'MCP').slice(0, 60),
    created_by: createdBy || null,
    created_at: new Date(),
    last_used_at: null,
    calls: 0,
    revoked_at: null,
  };
  const { insertedId } = await usersDb.collection(TOKEN_COLLECTION).insertOne(doc);
  return { token, id: String(insertedId), hint: doc.hint, label: doc.label, created_at: doc.created_at };
}

export async function resolveToken(usersDb, token) {
  if (typeof token !== 'string' || !token.startsWith(PREFIX) || token.length < 30) return null;
  const doc = await usersDb.collection(TOKEN_COLLECTION).findOne({ hash: hashToken(token), revoked_at: null });
  return doc ? { id: doc._id, dbName: doc.dbName } : null;
}

export async function touchToken(usersDb, id, calls = 1) {
  await usersDb.collection(TOKEN_COLLECTION).updateOne({ _id: id }, { $set: { last_used_at: new Date() }, $inc: { calls } }).catch(() => {});
}

export async function listTokens(usersDb, dbName) {
  const rows = await usersDb.collection(TOKEN_COLLECTION).find({ dbName, revoked_at: null }, { sort: { created_at: -1 }, projection: { hash: 0 } }).toArray();
  return rows.map((r) => ({ id: String(r._id), label: r.label, hint: r.hint, created_at: r.created_at, last_used_at: r.last_used_at, calls: r.calls || 0 }));
}

export async function revokeToken(usersDb, { id, dbName }) {
  const { ObjectId } = await import('mongodb');
  const res = await usersDb.collection(TOKEN_COLLECTION).updateOne({ _id: new ObjectId(id), dbName, revoked_at: null }, { $set: { revoked_at: new Date() } });
  return res.modifiedCount === 1;
}

export function bearerFrom(request) {
  const header = request.headers.get('authorization') || '';
  const m = header.match(/^Bearer\s+(\S+)$/i);
  return m ? m[1] : null;
}
