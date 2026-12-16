// The data behind a desk's screen, shared by the screen and the desk's agent.
import { runStoreTool } from './registry.js';
import { cached } from './cache.js';

const ARGS = { categories: { limit: 25 }, search: { limit: 25 }, cart: { limit: 25 }, campaigns: { limit: 15 }, profiles: { days: 90 } };

export async function loadScreen(db, dbName, desk, days = 7) {
  const entries = await Promise.all(desk.screen.map(async (tool) => {
    const args = tool === 'catalog' ? {} : { days, ...(ARGS[tool] || {}) };
    return [tool, await cached(`${dbName}:${tool}:${JSON.stringify(args)}`, () => runStoreTool(db, tool, args))];
  }));
  return Object.fromEntries(entries);
}
