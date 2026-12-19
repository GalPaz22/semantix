// Render services the agents run themselves: deploy, restart, roll back, run a job.
// Needs RENDER_API_KEY on the dashboard. Only services in RENDER_SERVICES (or the
// RENDER_SERVICES env JSON, same shape) can be touched.
//
// Every deploy is watched (watchDeploys, on every patrol tick): a deploy that fails
// to build or start never goes live (Render keeps the old one), and a deploy that
// went live but whose health check fails twice in a row is rolled back to the deploy
// that was live before it. That is the "auto with automatic rollback" contract.
const API = 'https://api.render.com/v1';
const DAY = 86400000;
const WATCH_TIMEOUT_MS = 45 * 60000;
const HEALTHY_AFTER_MS = 10 * 60000;

export const DEFAULT_SERVICES = {
  // Render names this service "semantix" (srv-d559… named dashboard-server is a suspended free copy).
  'dashboard-server': { id: 'srv-cvbd74lumphs73anihrg', health: 'https://api.semantix-ai.com/health', repo: 'GalPaz22/dashboard-server', branch: 'main' },
  'garmin-sync': { id: 'srv-dap87fh42hec7397uarg' },
  'manovino-concierge': { id: 'srv-d9ovfmnlk1mc73a3admg' },
  'promotion-engine': { id: 'srv-d6rv8f75r7bs7385aqpg' },
  'noresult-saver': { id: 'srv-d9age7gk1i2s73fjtuvg' },
  'search-optimizer': { id: 'srv-d9fr88741pts73epieng' },
};
export const DEFAULT_JOBS = {
  'manovino-stock-refresh': { id: 'crn-d44qlcodl3ps73bi0ce0' },
  onboarding: { id: 'crn-d6imbk4r85hc73a5toh0' },
};

function fromEnv(name, fallback) {
  try { const v = JSON.parse(process.env[name] || 'null'); return v && typeof v === 'object' ? v : fallback; } catch { return fallback; }
}
export const services = () => fromEnv('RENDER_SERVICES', DEFAULT_SERVICES);
export const jobs = () => fromEnv('RENDER_JOBS', DEFAULT_JOBS);
export const renderConfigured = () => !!process.env.RENDER_API_KEY;

async function call(path, { method = 'GET', body, request = fetch } = {}) {
  if (!process.env.RENDER_API_KEY) throw new Error('Render is not connected to the brain (RENDER_API_KEY is not set on the dashboard).');
  const res = await request(`${API}${path}`, {
    method, headers: { Authorization: `Bearer ${process.env.RENDER_API_KEY}`, accept: 'application/json', 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined, cache: 'no-store', signal: AbortSignal.timeout(15000),
  });
  const text = await res.text();
  let json = null; try { json = text ? JSON.parse(text) : null; } catch { json = { message: text.slice(0, 200) }; }
  if (!res.ok) throw new Error(`Render ${res.status}: ${json?.message || 'error'}`);
  return json;
}

export function serviceOf(name) {
  const s = services()[name];
  if (!s?.id) throw new Error(`Unknown service "${name}". Services: ${Object.keys(services()).join(', ')}`);
  return { name, ...s };
}
function jobOf(name) {
  const j = jobs()[name];
  if (!j?.id) throw new Error(`Unknown job "${name}". Jobs: ${Object.keys(jobs()).join(', ')}`);
  return { name, ...j };
}

const deployView = (d) => d && ({ id: d.id, status: d.status, commit: d.commit?.id?.slice(0, 8) || null, message: d.commit?.message?.split('\n')[0]?.slice(0, 120) || null, at: d.finishedAt || d.createdAt || null });
const unwrapDeploys = (rows) => (rows || []).map((r) => r.deploy || r);

export async function healthOk(url, request = fetch) {
  if (!url) return null;
  try { const r = await request(url, { cache: 'no-store', signal: AbortSignal.timeout(8000) }); return r.ok; } catch { return false; }
}

async function liveDeploy(id, opts) {
  const rows = unwrapDeploys(await call(`/services/${id}/deploys?limit=10`, opts));
  return { live: rows.find((d) => d.status === 'live') || null, recent: rows };
}

// What runs now on each service, how far it is behind its branch, and its health.
export async function infraStatus({ request = fetch } = {}) {
  if (!renderConfigured()) return { connected: false, note: 'RENDER_API_KEY is not set on the dashboard, so the agents cannot see or deploy Render services.' };
  const out = [];
  for (const [name, s] of Object.entries(services())) {
    const row = { service: name };
    try {
      const { live, recent } = await liveDeploy(s.id, { request });
      row.live = deployView(live);
      row.in_progress = deployView(recent.find((d) => /in_progress|created|queued/.test(d.status || '')));
      row.last_failed = deployView(recent.find((d) => /failed/.test(d.status || '')));
      if (s.repo && live?.commit?.id) {
        const cmp = await request(`https://api.github.com/repos/${s.repo}/compare/${live.commit.id}...${s.branch || 'main'}`, { headers: { accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(8000) }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
        if (cmp) row.waiting_commits = { count: cmp.ahead_by, latest: (cmp.commits || []).slice(-5).map((c) => ({ sha: c.sha.slice(0, 8), message: c.commit.message.split('\n')[0].slice(0, 100), at: c.commit.author?.date })) };
      }
      row.healthy = await healthOk(s.health, request);
    } catch (err) { row.error = err.message; }
    out.push(row);
  }
  return { connected: true, services: out, jobs: Object.keys(jobs()) };
}

export function planRender(kind, p) {
  if (kind === 'render_job') return { job: jobOf(p.service).name };
  const s = serviceOf(p.service);
  if (p.commit && !/^[a-f\d]{7,40}$/i.test(p.commit)) throw new Error('commit must be a git sha');
  if (kind === 'render_rollback' && p.deploy_id && !/^dep-[a-z\d]+$/i.test(p.deploy_id)) throw new Error('deploy_id must look like dep-…');
  return { service: s.name };
}

export async function applyRender(kind, p, opts = {}) {
  if (kind === 'render_job') {
    const j = jobOf(p.service);
    const run = await call(`/cron-jobs/${j.id}/runs`, { method: 'POST', ...opts });
    return { job: j.name, run_id: run?.id || null, started: true };
  }
  const s = serviceOf(p.service);
  const { live, recent } = await liveDeploy(s.id, opts);
  if (kind === 'render_restart') {
    await call(`/services/${s.id}/restart`, { method: 'POST', ...opts });
    return { service: s.name, restarted: true, live: deployView(live) };
  }
  if (kind === 'render_rollback') {
    const target = p.deploy_id || recent.find((d) => d.id !== live?.id && d.status === 'deactivated')?.id;
    if (!target) throw new Error('No earlier deploy to roll back to');
    const dep = await call(`/services/${s.id}/rollback`, { method: 'POST', body: { deployId: target }, ...opts });
    return { service: s.name, rolled_back_to: target, previous_deploy_id: live?.id || null, deploy_id: dep?.id || null };
  }
  // render_deploy
  if (recent.some((d) => /in_progress|created|queued/.test(d.status || ''))) throw new Error(`${s.name} already has a deploy in progress`);
  const baseline = await healthOk(s.health, opts.request);
  const dep = await call(`/services/${s.id}/deploys`, { method: 'POST', body: { clearCache: 'do_not_clear', ...(p.commit ? { commitId: p.commit } : {}) }, ...opts });
  return {
    service: s.name, deploy_id: dep?.id, commit: p.commit || 'latest of the branch',
    previous_deploy_id: live?.id || null, previous_commit: live?.commit?.id?.slice(0, 8) || null,
    baseline_health: baseline, watch: { state: 'deploying', since: new Date().toISOString(), failures: 0 },
  };
}

export async function undoRender(kind, result, opts = {}) {
  if (kind !== 'render_deploy' && kind !== 'render_rollback') throw new Error(`${kind} cannot be undone`);
  if (!result.previous_deploy_id) throw new Error('No earlier deploy recorded');
  const s = serviceOf(result.service);
  const dep = await call(`/services/${s.id}/rollback`, { method: 'POST', body: { deployId: result.previous_deploy_id }, ...opts });
  return { service: s.name, rolled_back_to: result.previous_deploy_id, deploy_id: dep?.id || null };
}

// One step of the watch for one deploy. Pure enough to test: returns the next watch
// state and whether to roll back.
export function nextWatch(watch, { status, healthy, baseline, now = Date.now(), liveSince = null }) {
  const w = { ...watch };
  const age = now - new Date(w.since).getTime();
  if (/failed|canceled/.test(status || '')) return { ...w, state: 'failed_old_kept', note: `Deploy ${status}; the previous deploy stayed live.` };
  if (status === 'live') {
    w.live_since ||= liveSince || new Date(now).toISOString();
    if (baseline && healthy === false) {
      w.failures = (w.failures || 0) + 1;
      if (w.failures >= 2) return { ...w, state: 'rollback', note: 'Health check failed twice after the deploy went live.' };
      return { ...w, state: 'checking' };
    }
    w.failures = 0;
    if (now - new Date(w.live_since).getTime() >= HEALTHY_AFTER_MS) return { ...w, state: 'healthy' };
    return { ...w, state: 'checking' };
  }
  if (status === 'deactivated') return { ...w, state: 'superseded' };
  if (age > WATCH_TIMEOUT_MS) return { ...w, state: 'timeout', note: 'Deploy did not finish in 45 minutes.' };
  return { ...w, state: 'deploying' };
}

// Called every patrol tick with the platform ledger (users.store_brain_actions).
export async function watchDeploys(col, opts = {}) {
  if (!renderConfigured()) return { watched: 0 };
  const rows = await col.find({ kind: 'render_deploy', status: 'done', 'result.watch.state': { $in: ['deploying', 'checking'] }, finished_at: { $gte: new Date(Date.now() - DAY) } }).limit(10).toArray();
  const out = [];
  for (const a of rows) {
    const s = serviceOf(a.result.service);
    let dep = null;
    try { dep = await call(`/services/${s.id}/deploys/${a.result.deploy_id}`, opts); } catch (err) { out.push({ id: String(a._id), error: err.message }); continue; }
    const healthy = dep?.status === 'live' ? await healthOk(s.health, opts.request) : null;
    let watch = nextWatch(a.result.watch, { status: dep?.status, healthy, baseline: a.result.baseline_health, liveSince: dep?.finishedAt });
    const set = { 'result.watch': watch };
    if (watch.state === 'rollback') {
      try {
        const undo = await undoRender('render_deploy', a.result, opts);
        watch = { ...watch, state: 'rolled_back' };
        Object.assign(set, { 'result.watch': watch, status: 'undone', undone_at: new Date(), undone_by: 'watch', undone_why: watch.note, undo_result: undo });
      } catch (err) { set['result.watch'] = { ...watch, state: 'rollback_failed', note: `${watch.note} Rollback failed: ${err.message}` }; }
    }
    await col.updateOne({ _id: a._id }, { $set: set });
    out.push({ id: String(a._id), service: s.name, state: set['result.watch'].state });
  }
  return { watched: out.length, deploys: out };
}
