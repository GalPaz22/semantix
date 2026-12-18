// MCP access tokens: shown once, stored only as a SHA-256 hash. A token covers one
// store (dbName) or, made by the admin, several (dbNames: one connector for all of
// them). Scope "read" hides every tool that changes a store; "write" keeps them,
// still under each store's autonomy. Tokens made before scopes existed keep the
// write tools they always had. Separate from the plugin API key, which sits in the
// store's public HTML.
import { createHash, randomBytes } from 'node:crypto';

export const TOKEN_COLLECTION = 'mcp_tokens';
const PREFIX = 'smx_mcp_';
export const SCOPES = ['read', 'write'];
export const MAX_STORES = 20;
const STORE_NAME = /^[\w-]{1,64}$/;

// Unique, valid store names, in the order given; throws on a bad one.
export function cleanStores(list) {
  const out = [];
  for (const raw of Array.isArray(list) ? list : []) {
    const name = String(raw ?? '').trim();
    if (!name) continue;
    if (!STORE_NAME.test(name)) throw new Error(`Bad store name: ${name.slice(0, 70)}`);
    if (!out.includes(name)) out.push(name);
  }
  if (out.length > MAX_STORES) throw new Error(`At most ${MAX_STORES} stores per token`);
  return out;
}

const storesOf = (doc) => (Array.isArray(doc.dbNames) && doc.dbNames.length ? doc.dbNames : doc.dbName ? [doc.dbName] : []);
const forStore = (dbName) => ({ $or: [{ dbName }, { dbNames: dbName }] });

export const hashToken = (token) => createHash('sha256').update(String(token)).digest('hex');

export async function createToken(usersDb, { dbName, dbNames, scope = 'read', label, createdBy }) {
  const stores = dbNames ? cleanStores(dbNames) : cleanStores([dbName]);
  if (!stores.length) throw new Error('dbName is required');
  if (!SCOPES.includes(scope)) throw new Error(`scope must be one of ${SCOPES.join(', ')}`);
  const token = PREFIX + randomBytes(24).toString('base64url');
  const doc = {
    hash: hashToken(token),
    hint: token.slice(-4),
    dbName: stores.length === 1 ? stores[0] : null,
    dbNames: stores,
    scope,
    label: String(label || 'MCP').slice(0, 60),
    created_by: createdBy || null,
    created_at: new Date(),
    last_used_at: null,
    calls: 0,
    revoked_at: null,
  };
  const { insertedId } = await usersDb.collection(TOKEN_COLLECTION).insertOne(doc);
  return { token, id: String(insertedId), hint: doc.hint, label: doc.label, created_at: doc.created_at, dbName: doc.dbName, dbNames: stores, scope };
}

export async function resolveToken(usersDb, token) {
  if (typeof token !== 'string' || !token.startsWith(PREFIX) || token.length < 30) return null;
  const doc = await usersDb.collection(TOKEN_COLLECTION).findOne({ hash: hashToken(token), revoked_at: null });
  if (!doc) return null;
  const dbNames = storesOf(doc);
  if (!dbNames.length) return null;
  return { id: doc._id, dbName: dbNames[0], dbNames, scope: doc.scope || 'write' };
}

export async function touchToken(usersDb, id, calls = 1) {
  await usersDb.collection(TOKEN_COLLECTION).updateOne({ _id: id }, { $set: { last_used_at: new Date() }, $inc: { calls } }).catch(() => {});
}

export async function listTokens(usersDb, dbName) {
  const rows = await usersDb.collection(TOKEN_COLLECTION).find({ ...forStore(dbName), revoked_at: null }, { sort: { created_at: -1 }, projection: { hash: 0 } }).toArray();
  return rows.map((r) => ({ id: String(r._id), label: r.label, hint: r.hint, created_at: r.created_at, last_used_at: r.last_used_at, calls: r.calls || 0, stores: storesOf(r), scope: r.scope || 'write' }));
}

export async function revokeToken(usersDb, { id, dbName }) {
  const { ObjectId } = await import('mongodb');
  const _id = ObjectId.isValid(id) ? new ObjectId(id) : id;
  const res = await usersDb.collection(TOKEN_COLLECTION).updateOne({ _id, ...forStore(dbName), revoked_at: null }, { $set: { revoked_at: new Date() } });
  return res.modifiedCount === 1;
}

export function bearerFrom(request) {
  const header = request.headers.get('authorization') || '';
  const m = header.match(/^Bearer\s+(\S+)$/i);
  return m ? m[1] : null;
}
