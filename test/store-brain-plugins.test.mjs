import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';

const { readZip, compareVersions, nextReleaseWatch, checkIds, checkFor, applyRelease } = await import('../lib/store-brain/plugins.js');
const { decide, defaultPolicy } = await import('../lib/store-brain/autonomy.js');
const { ACTION_KINDS } = await import('../lib/store-brain/action-kinds.js');

async function zipOf(files) {
  const z = new JSZip();
  for (const [n, t] of Object.entries(files)) z.file(n, t);
  return z.generateAsync({ type: 'nodebuffer' });
}
const MAIN = "<?php\n/**\n * Plugin Name: Semantix Search — Garmin\n * Version:     1.5.0\n */\nrequire_once __DIR__ . '/semantix-updater.php';\nsemantix_updater_register(array());\n";

test('a zip must be one folder with a versioned main file and the updater', async () => {
  const info = await readZip(await zipOf({ 'garmin-plugin/garmin-plugin.php': MAIN, 'garmin-plugin/semantix-updater.php': '<?php' }));
  assert.equal(info.folder, 'garmin-plugin'); assert.equal(info.version, '1.5.0'); assert.equal(info.main, 'garmin-plugin.php');
  await assert.rejects(async () => readZip(await zipOf({ 'garmin-plugin/garmin-plugin.php': MAIN.replace(/require_once.*\n.*\n/, '') })), /no semantix-updater/);
  await assert.rejects(async () => readZip(await zipOf({ 'a/a.php': MAIN, 'b/b.php': MAIN })), /one plugin folder/);
  await assert.rejects(async () => readZip(await zipOf({ 'a/a.php': '<?php // nothing' })), /No main plugin file/);
});

test('versions compare numerically; ids are checked', () => {
  assert.equal(compareVersions('1.10.0', '1.9.9'), 1);
  assert.equal(compareVersions('1.3.20261219', '1.2.20261207'), 1);
  assert.equal(compareVersions('1.0', '1.0.0'), 0);
  assert.throws(() => checkIds({ store: 'garmin', slug: '../x' }), /slug/);
  assert.throws(() => checkIds({ store: 'garmin', slug: 'a-b', version: '1.x' }), /version/);
});

test('plugin_release is a platform kind that acts alone with undo', () => {
  assert.ok(ACTION_KINDS.plugin_release.platform && ACTION_KINDS.plugin_release.undo);
  assert.equal(decide(defaultPolicy(), 'plugin_release').mode, 'auto');
});

test('release watch: site failure, pick-up timeout, broken store after install, healthy', () => {
  const t0 = Date.parse('2026-12-19T12:00:00Z');
  const w = { state: 'waiting', since: new Date(t0).toISOString(), failures: 0 };
  assert.equal(nextReleaseWatch(w, { beat: { version: '1.4.9' }, version: '1.5.0', now: t0 + 5 * 60000 }).state, 'waiting');
  assert.equal(nextReleaseWatch(w, { beat: { version: '1.4.9' }, version: '1.5.0', now: t0 + 61 * 60000 }).state, 'not_picked_up');
  const failed = nextReleaseWatch(w, { beat: { version: '1.4.9', last_update: { to: '1.5.0', ok: false, restored: true, error: 'health check: home page answered 500', at: new Date(t0 + 120000) } }, version: '1.5.0', now: t0 + 3 * 60000 });
  assert.equal(failed.state, 'failed_site_kept_old'); assert.match(failed.note, /put the old version back/);
  const one = nextReleaseWatch(w, { beat: { version: '1.5.0' }, version: '1.5.0', homeStatus: 502, now: t0 + 10 * 60000 });
  assert.equal(one.state, 'checking');
  assert.equal(nextReleaseWatch(one, { beat: { version: '1.5.0' }, version: '1.5.0', homeStatus: 503, now: t0 + 20 * 60000 }).state, 'rollback');
  // 403 from a security plugin is not a broken store.
  const ok = nextReleaseWatch(w, { beat: { version: '1.5.0' }, version: '1.5.0', homeStatus: 403, now: t0 + 10 * 60000 });
  assert.equal(nextReleaseWatch(ok, { beat: { version: '1.5.0' }, version: '1.5.0', homeStatus: 200, now: t0 + 26 * 60000 }).state, 'healthy');
});

function fakeUsersDb(seed) {
  const cols = {};
  const col = (n) => (cols[n] ||= { rows: [...(seed[n] || [])] });
  const match = (r, q) => Object.entries(q).every(([k, v]) => r[k] === v);
  return { cols, collection: (n) => ({
    findOne: async (q) => col(n).rows.find((r) => match(r, q)) || null,
    updateOne: async (q, u) => { const c = col(n); let r = c.rows.find((x) => match(x, q)); if (!r) { r = { ...q }; c.rows.push(r); } Object.assign(r, u.$set); return { modifiedCount: 1 }; },
  }) };
}

test('the site gets an update only when its version differs from the target, downgrades included', async () => {
  const db = fakeUsersDb({ plugin_releases: [{ store: 'garmin', slug: 'garmin-plugin', version: '1.5.0', sha256: 'a'.repeat(64), size: 10 }, { store: 'garmin', slug: 'garmin-plugin', version: '1.4.9', sha256: 'b'.repeat(64), size: 9 }] });
  const ch = { _id: 'garmin:garmin-plugin', store: 'garmin', slug: 'garmin-plugin', target: '1.5.0' };
  assert.equal((await checkFor(db, ch, { version: '1.5.0' })).action, 'none');
  const up = await checkFor(db, ch, { version: '1.4.9', site: 'https://www.garmin.co.il/' });
  assert.equal(up.action, 'update'); assert.equal(up.version, '1.5.0'); assert.equal(up.downgrade, false);
  const down = await checkFor(db, { ...ch, target: '1.4.9' }, { version: '1.5.0' });
  assert.equal(down.downgrade, true);
  assert.equal(db.cols.plugin_heartbeats.rows[0].site, 'https://www.garmin.co.il/');
});

test('a release points the channel, keeps the previous version and nudges the site', async () => {
  const db = fakeUsersDb({
    plugin_channels: [{ _id: 'garmin:garmin-plugin', store: 'garmin', slug: 'garmin-plugin', target: '1.5.0' }],
    plugin_releases: [{ store: 'garmin', slug: 'garmin-plugin', version: '1.5.1' }],
    plugin_heartbeats: [{ _id: 'garmin:garmin-plugin', version: '1.5.0', site: 'https://www.garmin.co.il/' }],
  });
  const pinged = [];
  const r = await applyRelease(db, { target_store: 'garmin', plugin: 'garmin-plugin', version: '1.5.1' }, { request: async (u) => { pinged.push(String(u)); return { status: 200 }; } });
  assert.equal(r.previous_version, '1.5.0');
  assert.equal(db.cols.plugin_channels.rows[0].target, '1.5.1');
  assert.match(pinged[0], /wp-json\/semantix-updater\/v1\/check\?slug=garmin-plugin/);
  await assert.rejects(() => applyRelease(db, { target_store: 'garmin', plugin: 'garmin-plugin', version: '9.9.9' }), /not uploaded/);
});
