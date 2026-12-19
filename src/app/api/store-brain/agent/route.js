// Streams a desk agent (body.desk, default home = the orchestrator) as NDJSON lines: {type:'tool'|'text'|'error', ...}.
import { getServerSession } from 'next-auth/next';
import { authOptions } from '../../auth/[...nextauth]/route';
import { resolveBrainStore } from '/lib/store-brain/access';
import { runStoreTool } from '/lib/store-brain/registry';
import { runDesk, skillPrompt } from '/lib/store-brain/agent';
import { cached } from '/lib/store-brain/cache';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function POST(request) {
  const body = await request.json().catch(() => ({}));
  const store = await resolveBrainStore(await getServerSession(authOptions), body.dbName);
  if (store.error) return Response.json({ error: store.error }, { status: store.status });

  const history = (Array.isArray(body.messages) ? body.messages : [])
    .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string' && m.content.trim())
    .map((m) => ({ role: m.role, content: m.content.slice(0, 8000) }))
    .slice(-16);
  if (body.skill) {
    const prompt = skillPrompt(body.skill, body.args);
    if (!prompt) return Response.json({ error: 'Unknown skill' }, { status: 400 });
    history.push({ role: 'user', content: prompt });
  }
  if (!history.length || history[history.length - 1].role !== 'user') return Response.json({ error: 'Missing question' }, { status: 400 });

  const db = store.client.db(store.dbName);
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const send = (event) => controller.enqueue(encoder.encode(JSON.stringify(event) + '\n'));
      try {
        send({ type: 'tool', name: 'store_snapshot', args: { days: 7 } });
        const snapshot = await cached(`${store.dbName}:store_snapshot:7`, () => runStoreTool(db, 'store_snapshot', { days: 7 }));
        for await (const event of runDesk({ db, deskId: typeof body.desk === 'string' ? body.desk : 'home', dbName: store.dbName, snapshot, messages: history, usersDb: store.usersDb, platformOk: store.isAdmin === true })) send(event);
      } catch (err) {
        console.error('[store-brain agent]', err);
        send({ type: 'error', message: err.message });
      } finally {
        controller.close();
      }
    },
  });
  return new Response(stream, { headers: { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', 'X-Accel-Buffering': 'no' } });
}
