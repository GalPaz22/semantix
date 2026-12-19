// Plugin update channel: our WordPress plugins update themselves from here, with no
// click by the store. Everything lives in the users DB:
//   plugin_channels   _id "<store>:<slug>": token hash, the version the store should
//                     run (target) and the one before it.
//   plugin_releases   one row per uploaded zip (store, slug, version, sha256, size).
//   plugin_zips       GridFS bucket with the zip bytes.
//   plugin_heartbeats _id "<store>:<slug>": what the site last said: version, WP, PHP,
//                     the last update it ran and how it ended.
//
// The site side (semantix-updater.php inside each plugin) asks every 10 minutes (or
// when pinged); when target ≠ installed it downloads the zip with its token, checks
// the sha256, keeps a copy of the plugin folder, installs, loads its own home page,
// and puts the copy back if the page fails. It reports the result here.
//
// One token per store+plugin, made at build time and baked into that store's zip;
// only its sha256 is kept here. A token reads only its own channel.
import { createHash, timingSafeEqual } from 'node:crypto';

const CHANNELS = 'plugin_channels';
const RELEASES = 'plugin_releases';
const BEATS = 'plugin_heartbeats';
const BUCKET = 'plugin_zips';
const MAX_ZIP = 4 * 1024 * 1024;
const WATCH_MS = 60 * 60000;
const DAY = 86400000;

export const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');
const SLUG = /^[a-z0-9][a-z0-9-]{1,60}$/;
const STORE = /^[A-Za-z0-9][A-Za-z0-9_-]{1,60}$/;
const VERSION = /^\d+(\.\d+){1,3}$/;

export function checkIds({ store, slug, version } = {}) {
  if (!STORE.test(String(store || ''))) throw new Error('store must be the store dbName');
  if (!SLUG.test(String(slug || ''))) throw new Error('slug must be the plugin folder name');
  if (version !== undefined && !VERSION.test(String(version || ''))) throw new Error('version must look like 1.2.3');
  return { store: String(store), slug: String(slug), ...(version !== undefined ? { version: String(version) } : {}) };
}

export function compareVersions(a, b) {
  const x = String(a).split('.').map(Number); const y = String(b).split('.').map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i += 1) { const d = (x[i] || 0) - (y[i] || 0); if (d) return Math.sign(d); }
  return 0;
}

// The zip's folder, main file and header version. WordPress installs the top folder
// as the plugin folder, so it must equal the slug, and the updater must be inside.
export async function readZip(buf) {
  if (!buf?.length || buf.length > MAX_ZIP) throw new Error(`zip must be 1 B – ${MAX_ZIP / 1048576} MB`);
  const JSZip = (await import('jszip')).default;
  const zip = await JSZip.loadAsync(buf);
  const names = Object.keys(zip.files);
  const tops = [...new Set(names.map((n) => n.split('/')[0]).filter((n) => n && n !== '__MACOSX'))];
  if (tops.length !== 1) throw new Error(`zip must hold one plugin folder, found: ${tops.join(', ') || 'none'}`);
  const folder = tops[0];
  let main = null; let version = null; let updater = false;
  for (const n of names) {
    const parts = n.split('/');
    if (parts.length !== 2 || !n.endsWith('.php')) continue;
    const text = await zip.file(n).async('string');
    if (/semantix_updater_register\s*\(/.test(text) || parts[1] === 'semantix-updater.php') updater = true;
    const head = text.slice(0, 8192);
    if (/Plugin Name:/i.test(head)) { main = parts[1]; version = head.match(/^[\s*#@]*Version:\s*([\d.]+)/mi)?.[1] || null; }
  }
  if (!main) throw new Error('No main plugin file (a .php with "Plugin Name:") at the top of the folder');
  if (!version || !VERSION.test(version)) throw new Error(`Main file ${main} has no usable Version header`);
  if (!updater) throw new Error('This zip has no semantix-updater.php: once installed, the store could never be updated remotely again');
  return { folder, main, version, sha256: sha256(buf), size: buf.length };
}

async function bucket(usersDb) {
  const { GridFSBucket } = await import('mongodb');
  return new GridFSBucket(usersDb, { bucketName: BUCKET });
}

// Upload one zip. The first upload for a store+plugin creates its channel with the
// token hash the build made; later uploads must carry the same token hash.
export async function publishRelease(usersDb, { store, slug, buf, tokenHash, notes = null, by = null }) {
  checkIds({ store, slug });
  if (!/^[a-f\d]{64}$/.test(String(tokenHash || ''))) throw new Error('token_hash (sha256 of the store token baked into the zip) is required');
  const info = await readZip(buf);
  if (info.folder !== slug) throw new Error(`zip folder is "${info.folder}", expected "${slug}"`);
  const id = `${store}:${slug}`;
  const channel = await usersDb.collection(CHANNELS).findOne({ _id: id });
  if (channel && channel.token_hash !== tokenHash) throw new Error('This zip was built with another token than the store runs; rebuild with the saved token');
  if (await usersDb.collection(RELEASES).findOne({ store, slug, version: info.version })) throw new Error(`${slug} ${info.version} is already uploaded for ${store}; bump the version`);
  const b = await bucket(usersDb);
  const fileId = await new Promise((resolve, reject) => {
    const up = b.openUploadStream(`${store}/${slug}-${info.version}.zip`, { metadata: { store, slug, version: info.version, sha256: info.sha256 } });
    up.on('error', reject); up.on('finish', () => resolve(up.id)); up.end(buf);
  });
  const row = { store, slug, version: info.version, sha256: info.sha256, size: info.size, main: info.main, file_id: fileId, notes: notes ? String(notes).slice(0, 500) : null, created_at: new Date(), created_by: by };
  await usersDb.collection(RELEASES).insertOne(row);
  if (!channel) await usersDb.collection(CHANNELS).insertOne({ _id: id, store, slug, token_hash: tokenHash, target: null, previous: null, created_at: new Date() });
  return { store, slug, version: info.version, sha256: info.sha256, size: info.size, channel: channel ? 'existing' : 'created' };
}

export async function authChannel(usersDb, { store, slug, token }) {
  checkIds({ store, slug });
  const row = await usersDb.collection(CHANNELS).findOne({ _id: `${store}:${slug}` });
  if (!row || !token) return null;
  const a = Buffer.from(sha256(String(token))); const b = Buffer.from(row.token_hash);
  return a.length === b.length && timingSafeEqual(a, b) ? row : null;
}

// What the site asks every 10 minutes. It also counts as a heartbeat.
export async function checkFor(usersDb, channel, site = {}) {
  await beat(usersDb, channel, site);
  const release = channel.target ? await usersDb.collection(RELEASES).findOne({ store: channel.store, slug: channel.slug, version: channel.target }) : null;
  if (!release || release.version === site.version) return { action: 'none', target: channel.target || null };
  return { action: 'update', version: release.version, sha256: release.sha256, size: release.size, downgrade: site.version ? compareVersions(release.version, site.version) < 0 : false };
}

export async function beat(usersDb, channel, site = {}) {
  const set = {
    store: channel.store, slug: channel.slug, last_seen: new Date(),
    ...(site.version && VERSION.test(site.version) ? { version: site.version } : {}),
    ...(site.wp ? { wp: String(site.wp).slice(0, 20) } : {}), ...(site.php ? { php: String(site.php).slice(0, 20) } : {}),
    ...(site.site ? { site: String(site.site).slice(0, 200) } : {}),
  };
  const r = site.report;
  if (r && typeof r === 'object') {
    set.last_update = { from: String(r.from || '').slice(0, 20) || null, to: String(r.to || '').slice(0, 20) || null, ok: r.ok === true, restored: r.restored === true, error: r.error ? String(r.error).slice(0, 500) : null, at: new Date() };
  }
  await usersDb.collection(BEATS).updateOne({ _id: `${channel.store}:${channel.slug}` }, { $set: set }, { upsert: true });
}

export async function openZip(usersDb, { store, slug, version }) {
  const rel = await usersDb.collection(RELEASES).findOne({ store, slug, version });
  if (!rel) return null;
  const b = await bucket(usersDb);
  const chunks = [];
  for await (const c of b.openDownloadStream(rel.file_id)) chunks.push(c);
  const buf = Buffer.concat(chunks);
  if (sha256(buf) !== rel.sha256) throw new Error('Stored zip does not match its sha256');
  return { buf, release: rel };
}

// Status for the agents: per store+plugin the target, what runs, when last seen,
// the last update and the versions it can go to.
export async function pluginStatus(usersDb, { store } = {}) {
  const q = store ? { store } : {};
  const [channels, beats, releases] = await Promise.all([
    usersDb.collection(CHANNELS).find(q, { projection: { token_hash: 0 } }).toArray(),
    usersDb.collection(BEATS).find(q).toArray(),
    usersDb.collection(RELEASES).find(q, { projection: { file_id: 0 }, sort: { created_at: -1 } }).toArray(),
  ]);
  return {
    plugins: channels.map((c) => {
      const b = beats.find((x) => x._id === c._id);
      const rel = releases.filter((r) => r.store === c.store && r.slug === c.slug).sort((x, y) => compareVersions(y.version, x.version));
      return {
        store: c.store, plugin: c.slug, target: c.target || null, previous: c.previous || null,
        running: b?.version || null, last_seen: b?.last_seen || null,
        reachable: !!(b?.last_seen && Date.now() - new Date(b.last_seen) < 2 * 3600000),
        last_update: b?.last_update || null,
        releases: rel.slice(0, 6).map((r) => ({ version: r.version, at: r.created_at, notes: r.notes })),
        waiting: rel[0] && (!b?.version || compareVersions(rel[0].version, b.version) > 0) ? rel[0].version : null,
      };
    }),
    note: 'A store appears here once its first zip with the updater was uploaded. "reachable" = the site checked in within 2 h (it checks every 10 min once the updater version is installed).',
  };
}

// ── plugin_release / undo ──────────────────────────────────────────────────────
export async function planRelease(usersDb, p) {
  const { store, slug, version } = checkIds({ store: p.target_store, slug: p.plugin, version: p.version });
  const channel = await usersDb.collection(CHANNELS).findOne({ _id: `${store}:${slug}` });
  if (!channel) throw new Error(`No update channel for ${slug} in ${store}: the updater version was never uploaded`);
  if (!(await usersDb.collection(RELEASES).findOne({ store, slug, version }))) throw new Error(`${slug} ${version} is not uploaded for ${store}`);
  if (channel.target === version) throw new Error(`${store} is already set to ${slug} ${version}`);
  return { channel, store, slug, version };
}

// Point the store at a version and ask the site to check now (best effort; the site
// checks by itself every 10 minutes anyway).
export async function applyRelease(usersDb, p, { request = fetch } = {}) {
  const { channel, store, slug, version } = await planRelease(usersDb, p);
  const beatRow = await usersDb.collection(BEATS).findOne({ _id: channel._id });
  const previous = channel.target || beatRow?.version || null;
  await usersDb.collection(CHANNELS).updateOne({ _id: channel._id }, { $set: { target: version, previous, updated_at: new Date() } });
  const ping = beatRow?.site ? await pingSite(beatRow.site, slug, request) : 'unknown site';
  return { store, plugin: slug, version, previous_version: previous, ping, watch: { state: 'waiting', since: new Date().toISOString(), site: beatRow?.site || null, failures: 0 } };
}

export async function undoRelease(usersDb, result, opts = {}) {
  if (!result.previous_version) throw new Error('No earlier version recorded to go back to');
  const id = `${result.store}:${result.plugin}`;
  await usersDb.collection(CHANNELS).updateOne({ _id: id }, { $set: { target: result.previous_version, previous: result.version, updated_at: new Date() } });
  const beatRow = await usersDb.collection(BEATS).findOne({ _id: id });
  const ping = beatRow?.site ? await pingSite(beatRow.site, result.plugin, opts.request || fetch) : 'unknown site';
  return { store: result.store, plugin: result.plugin, back_to: result.previous_version, ping };
}

async function pingSite(site, slug, request) {
  try {
    const u = new URL('/wp-json/semantix-updater/v1/check', site);
    u.searchParams.set('slug', slug);
    const r = await request(u, { method: 'POST', cache: 'no-store', signal: AbortSignal.timeout(8000) });
    return r.status;
  } catch (err) { return err.message; }
}

// Next state of a release watch (pure, tested). beat = the heartbeat row now.
export function nextReleaseWatch(watch, { beat: b, version, homeStatus = null, now = Date.now() }) {
  const w = { ...watch };
  const since = new Date(w.since).getTime();
  const u = b?.last_update;
  const reportedAfter = u && new Date(u.at).getTime() >= since - 60000 && u.to === version;
  if (reportedAfter && !u.ok) return { ...w, state: 'failed_site_kept_old', note: `The site could not install it${u.restored ? ' and put the old version back' : ''}: ${u.error || 'unknown error'}` };
  if (b?.version === version) {
    if (homeStatus && homeStatus >= 500) {
      w.failures = (w.failures || 0) + 1;
      if (w.failures >= 2) return { ...w, state: 'rollback', note: `Store home page answered ${homeStatus} twice after the update` };
      return { ...w, state: 'checking' };
    }
    w.failures = 0;
    w.installed_at ||= new Date(now).toISOString();
    if (now - new Date(w.installed_at).getTime() >= 15 * 60000) return { ...w, state: 'healthy' };
    return { ...w, state: 'checking' };
  }
  if (now - since > WATCH_MS) return { ...w, state: 'not_picked_up', note: 'The site did not install it within an hour (is the updater version installed and the site checking in?)' };
  return { ...w, state: 'waiting' };
}

async function homeStatus(site, request) {
  if (!site) return null;
  try { const r = await request(site, { cache: 'no-store', redirect: 'follow', signal: AbortSignal.timeout(10000) }); return r.status; } catch { return null; }
}

// Every patrol tick: follow plugin releases the agents made. A site that failed sends
// the channel back so it does not try again; a store whose home page breaks after
// the update is sent back to the version before (the site downgrades itself).
export async function watchReleases(usersDb, { request = fetch } = {}) {
  const col = usersDb.collection('store_brain_actions');
  const rows = await col.find({ kind: 'plugin_release', status: 'done', 'result.watch.state': { $in: ['waiting', 'checking'] }, finished_at: { $gte: new Date(Date.now() - DAY) } }).limit(10).toArray();
  const out = [];
  for (const a of rows) {
    const r = a.result;
    const b = await usersDb.collection(BEATS).findOne({ _id: `${r.store}:${r.plugin}` });
    const status = b?.version === r.version ? await homeStatus(b.site || r.watch.site, request) : null;
    let watch = nextReleaseWatch(r.watch, { beat: b, version: r.version, homeStatus: status });
    const set = { 'result.watch': watch };
    if (watch.state === 'rollback' || watch.state === 'failed_site_kept_old') {
      try {
        const undo = r.previous_version ? await undoRelease(usersDb, r, { request }) : null;
        if (watch.state === 'rollback') watch = { ...watch, state: 'rolled_back' };
        Object.assign(set, { 'result.watch': watch, status: 'undone', undone_at: new Date(), undone_by: 'watch', undone_why: watch.note, undo_result: undo });
      } catch (err) { set['result.watch'] = { ...watch, state: 'rollback_failed', note: `${watch.note} Rollback failed: ${err.message}` }; }
    }
    await col.updateOne({ _id: a._id }, { $set: set });
    out.push({ id: String(a._id), store: r.store, plugin: r.plugin, state: set['result.watch'].state });
  }
  return { watched: out.length, releases: out };
}
