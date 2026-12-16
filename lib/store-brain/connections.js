// Outside accounts a store connects to its brain (Meta Ads, Flashy e-mail + SMS).
// One document per store and kind in users.store_connections. The secret (access
// token / API key) is sealed with AES-256-GCM under BRAIN_CONNECTIONS_KEY and only
// opened on the server, right before a call; screens and agents see the status.
import crypto from 'node:crypto';

export const CONNECTION_KINDS = {
  meta: {
    title: 'Meta Ads',
    secretLabel: 'System User access token',
    // ad_account_id: act_… or digits. pixel_id is optional (shown, used later for CAPI).
    fields: ['ad_account_id', 'pixel_id'],
    required: ['ad_account_id'],
  },
  flashy: {
    title: 'Flashy (אימייל ו-SMS)',
    secretLabel: 'Flashy API key',
    // sms_from: approved sender name. test_*: the only recipients a test message may go to.
    fields: ['sms_from', 'email_from', 'email_from_name', 'test_phone', 'test_email'],
    required: [],
  },
};

const COLLECTION = 'store_connections';

function key() {
  const raw = process.env.BRAIN_CONNECTIONS_KEY;
  if (!raw) throw new Error('BRAIN_CONNECTIONS_KEY is not set on the server');
  const buf = /^[0-9a-f]{64}$/i.test(raw) ? Buffer.from(raw, 'hex') : Buffer.from(raw, 'base64');
  if (buf.length !== 32) throw new Error('BRAIN_CONNECTIONS_KEY must be 32 bytes (64 hex chars or base64)');
  return buf;
}

export function seal(text) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key(), iv);
  const data = Buffer.concat([cipher.update(String(text), 'utf8'), cipher.final()]);
  return `v1.${iv.toString('base64')}.${cipher.getAuthTag().toString('base64')}.${data.toString('base64')}`;
}

export function unseal(sealed) {
  const [v, iv, tag, data] = String(sealed || '').split('.');
  if (v !== 'v1' || !iv || !tag || !data) throw new Error('Unreadable stored secret');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key(), Buffer.from(iv, 'base64'));
  decipher.setAuthTag(Buffer.from(tag, 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(data, 'base64')), decipher.final()]).toString('utf8');
}

const idOf = (dbName, kind) => `${dbName}:${kind}`;
const clean = (v) => (typeof v === 'string' ? v.trim().slice(0, 300) : v == null ? undefined : String(v).slice(0, 300));

function publicView(doc, kind) {
  if (!doc) return { kind, title: CONNECTION_KINDS[kind].title, connected: false };
  return {
    kind, title: CONNECTION_KINDS[kind].title, connected: true,
    config: doc.config || {}, secret_hint: doc.secret_hint, account: doc.account || null,
    checked_at: doc.checked_at || null, check_error: doc.check_error || null,
    updated_at: doc.updated_at, updated_by: doc.updated_by,
  };
}

export async function listConnections(usersDb, dbName) {
  const docs = await usersDb.collection(COLLECTION).find({ dbName }).toArray();
  return Object.keys(CONNECTION_KINDS).map((kind) => publicView(docs.find((d) => d.kind === kind), kind));
}

// Saves config and, when given, a new secret. A blank secret keeps the stored one.
export async function saveConnection(usersDb, dbName, kind, { secret, config = {} } = {}, by) {
  const spec = CONNECTION_KINDS[kind];
  if (!spec) throw new Error(`Unknown connection: ${kind}`);
  const existing = await usersDb.collection(COLLECTION).findOne({ _id: idOf(dbName, kind) });
  const cfg = {};
  for (const f of spec.fields) { const v = clean(config[f]); if (v) cfg[f] = v; }
  if (kind === 'meta' && cfg.ad_account_id) cfg.ad_account_id = cfg.ad_account_id.replace(/^act_/, '').replace(/\D/g, '');
  for (const f of spec.required) if (!cfg[f]) throw new Error(`${f} is required`);
  const s = clean(secret);
  if (!s && !existing?.secret) throw new Error(`${spec.secretLabel} is required`);
  const set = { dbName, kind, config: cfg, updated_at: new Date(), updated_by: by || null };
  if (s) Object.assign(set, { secret: seal(s), secret_hint: s.slice(-4), checked_at: null, check_error: null, account: null });
  await usersDb.collection(COLLECTION).updateOne({ _id: idOf(dbName, kind) }, { $set: set, $setOnInsert: { created_at: new Date() } }, { upsert: true });
  return publicView({ ...existing, ...set }, kind);
}

export async function removeConnection(usersDb, dbName, kind) {
  await usersDb.collection(COLLECTION).deleteOne({ _id: idOf(dbName, kind) });
}

export async function recordCheck(usersDb, dbName, kind, { account = null, error = null }) {
  await usersDb.collection(COLLECTION).updateOne({ _id: idOf(dbName, kind) }, { $set: { checked_at: new Date(), account, check_error: error } });
}

// Server-only: config + the opened secret, or null when the store has not connected.
export async function openConnection(usersDb, dbName, kind) {
  if (!usersDb) return null;
  const doc = await usersDb.collection(COLLECTION).findOne({ _id: idOf(dbName, kind) });
  if (!doc?.secret) return null;
  return { config: doc.config || {}, secret: unseal(doc.secret), account: doc.account || null };
}
