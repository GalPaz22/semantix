// The data behind a desk's screen, shared by the screen and the desk's agent.
import { runStoreTool } from './registry.js';
import { cached } from './cache.js';

const ARGS = { categories: { limit: 25 }, search: { limit: 25 }, cart: { limit: 25 }, campaigns: { limit: 15 }, profiles: { days: 90 }, meta_ads: { limit: 25 }, actions: { limit: 20 } };
const NO_DAYS = new Set(['catalog', 'actions']);
// Outside accounts (Meta, Flashy) never hold a screen up for long or break it.
const OUTSIDE = new Set(['meta_ads', 'messaging']);
const settle = (p, ms) => Promise.race([p, new Promise((resolve) => setTimeout(() => resolve({ error: 'timeout' }), ms))]).catch((e) => ({ error: e.message }));

export async function loadScreen(db, dbName, desk, days = 7, ctx = {}) {
  const entries = await Promise.all(desk.screen.map(async (tool) => {
    const args = NO_DAYS.has(tool) ? (ARGS[tool] || {}) : { days: tool === 'meta_ads' ? Math.min(90, days) : days, ...(ARGS[tool] || {}) };
    const read = () => runStoreTool(db, tool, args, { ...ctx, dbName });
    if (tool === 'actions') return [tool, await read()];
    const value = cached(`${dbName}:${tool}:${JSON.stringify(args)}`, read);
    return [tool, OUTSIDE.has(tool) ? await settle(value, 15000) : await value];
  }));
  return Object.fromEntries(entries);
}
