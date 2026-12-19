// A stateless MCP server (Streamable HTTP, JSON responses) over the store tools.
// One request in, one JSON-RPC response out; no sessions, so it runs on Vercel.
//
// The token decides which stores a client sees and whether it may change them:
// - one store: the tools work on that store, as before;
// - several stores (an admin token): every tool takes a required `store`, one of
//   the token's stores, and list_stores names them. Nothing else can point a call
//   at a store outside the token.
// - scope "read": tools that change a store are not listed and are refused, and
//   ask_agent runs the desks without them.
// ask_agent puts the store brain's own agents (the desks) behind one tool.
import { TOOL_LIST, runStoreTool } from './registry.js';
import { SKILLS, skillMessages, AGENT_GUIDE } from './skills.js';
import { DESKS } from './desks.js';
import { cached } from './cache.js';

export const SUPPORTED_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'];
const SERVER_INFO = { name: 'semantix-store-brain', title: 'Semantix store brain', version: '1.1.0' };

const ok = (id, result) => ({ jsonrpc: '2.0', id, result });
const fail = (id, code, message) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } });
const textResult = (id, data) => ok(id, { content: [{ type: 'text', text: JSON.stringify(data) }], structuredContent: Array.isArray(data) ? { items: data } : data, isError: false });
const errorResult = (id, message) => ok(id, { content: [{ type: 'text', text: `Error: ${message}` }], isError: true });

// The old context ({ db, dbName }) still works: it is one store with write scope.
function normalize(ctx = {}) {
  const stores = ctx.stores?.length ? ctx.stores : [ctx.dbName].filter(Boolean);
  return {
    ...ctx,
    stores,
    scope: ctx.scope || 'write',
    dbFor: ctx.dbFor || (() => ctx.db),
    multi: stores.length > 1,
  };
}

const ASK_AGENT = {
  name: 'ask_agent',
  description: `Ask the store brain's agents a question and get their written answer, as in the dashboard. desk "home" (default) is the editor-in-chief: it reads the store's front page, sends sharp questions to up to three specialist desks and joins their answers. Or ask one desk directly: ${DESKS.filter((d) => !d.orchestrator).map((d) => `${d.id} = ${d.tagline}`).join(' | ')}. Answers come in Hebrew and take up to about 40 seconds. Use the data tools for exact numbers; use this for the agents' reading and recommendations.`,
  inputSchema: {
    type: 'object',
    properties: {
      question: { type: 'string', description: 'The question, in any language.' },
      desk: { type: 'string', enum: DESKS.map((d) => d.id), description: 'Which desk answers. Default home.' },
    },
    required: ['question'],
  },
};
const ALLOW_ACTIONS = { type: 'boolean', description: 'true = the desks may also act (search rules, CDN settings, campaigns, Meta) where the store\'s autonomy allows. Default false: they only read and advise.' };

const LIST_STORES = {
  name: 'list_stores',
  description: 'The stores this connection can see. Every other tool takes one of them as `store`.',
  inputSchema: { type: 'object', properties: {} },
};

function toolsFor(ctx) {
  const storeProp = ctx.multi ? { store: { type: 'string', enum: ctx.stores, description: 'Which store (from list_stores).' } } : null;
  const withStore = (schema) => (storeProp ? { ...schema, properties: { ...storeProp, ...schema.properties }, required: ['store', ...(schema.required || [])] } : schema);
  const canWrite = ctx.scope === 'write';
  const tools = TOOL_LIST.filter((t) => !t.platform && (canWrite || !t.write)).map(({ write, platform, ...t }) => ({
    ...t,
    inputSchema: withStore(t.inputSchema),
    annotations: write
      ? { readOnlyHint: false, destructiveHint: t.name !== 'propose_action', idempotentHint: true, openWorldHint: false }
      : { readOnlyHint: true, openWorldHint: t.name === 'meta_ads' || t.name === 'messaging' },
  }));
  const ask = canWrite ? { ...ASK_AGENT.inputSchema, properties: { ...ASK_AGENT.inputSchema.properties, allow_actions: ALLOW_ACTIONS } } : ASK_AGENT.inputSchema;
  tools.push({ ...ASK_AGENT, inputSchema: withStore(ask), annotations: { readOnlyHint: !canWrite, destructiveHint: canWrite, openWorldHint: true } });
  if (ctx.multi) tools.unshift({ ...LIST_STORES, annotations: { readOnlyHint: true, openWorldHint: false } });
  return tools;
}

// Picks the store for a call: the only one, or `store`, which must be the token's.
function storeFor(ctx, args) {
  if (!ctx.multi) return ctx.stores[0];
  const name = typeof args.store === 'string' ? args.store.trim() : '';
  if (!name) throw new Error(`store is required: one of ${ctx.stores.join(', ')}`);
  if (!ctx.stores.includes(name)) throw new Error(`This connection has no store "${name.slice(0, 64)}". Stores: ${ctx.stores.join(', ')}`);
  return name;
}

async function askAgent(ctx, dbName, args) {
  const question = typeof args.question === 'string' ? args.question.trim().slice(0, 8000) : '';
  if (!question) throw new Error('question is required');
  const deskId = DESKS.some((d) => d.id === args.desk) ? args.desk : 'home';
  const readOnly = !(ctx.scope === 'write' && args.allow_actions === true);
  const db = ctx.dbFor(dbName);
  const runDesk = ctx.runDesk || (await import('./agent.js')).runDesk;
  const snapshot = await cached(`${dbName}:store_snapshot:7`, () => runStoreTool(db, 'store_snapshot', { days: 7 })).catch(() => null);
  let answer = '';
  const tools = [];
  const consulted = [];
  for await (const ev of runDesk({ db, deskId, dbName, snapshot, messages: [{ role: 'user', content: question }], usersDb: ctx.usersDb, by: 'mcp', readOnly })) {
    if (ev.type === 'text') answer += ev.text;
    else if (ev.type === 'tool') tools.push(ev.name);
    else if (ev.type === 'desk_done') consulted.push({ desk: ev.desk, tools: ev.tools, answer: ev.answer });
  }
  const desk = DESKS.find((d) => d.id === deskId);
  return { store: dbName, desk: deskId, desk_name: desk.name, read_only: readOnly, answer: answer.trim(), tools_used: tools, consulted };
}

async function handleOne(msg, ctx) {
  if (!msg || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') return fail(msg?.id, -32600, 'Invalid request');
  const { id, method, params = {} } = msg;
  const isNotification = id === undefined || id === null;
  if (isNotification) return null; // notifications/initialized, cancelled, …: nothing to answer

  switch (method) {
    case 'initialize': {
      const asked = params.protocolVersion;
      const where = ctx.multi
        ? `Stores: ${ctx.stores.join(', ')}. Every tool takes \`store\`. Start with store_snapshot for the store you are asked about.`
        : `Store: ${ctx.stores[0]}. Start with store_snapshot.`;
      const scope = ctx.scope === 'write' ? '' : '\nThis connection is read-only: it cannot change any store.';
      return ok(id, {
        protocolVersion: SUPPORTED_VERSIONS.includes(asked) ? asked : SUPPORTED_VERSIONS[0],
        capabilities: { tools: { listChanged: false }, prompts: { listChanged: false } },
        serverInfo: { ...SERVER_INFO, title: `${SERVER_INFO.title}: ${ctx.multi ? `${ctx.stores.length} stores` : ctx.stores[0]}` },
        instructions: `${AGENT_GUIDE}\n\n${where}${scope}`,
      });
    }
    case 'ping':
      return ok(id, {});
    case 'tools/list':
      return ok(id, { tools: toolsFor(ctx) });
    case 'tools/call': {
      const { name, arguments: args = {} } = params;
      const tool = toolsFor(ctx).find((t) => t.name === name);
      if (!tool) {
        const hidden = TOOL_LIST.some((t) => t.name === name && t.write);
        return fail(id, -32602, hidden ? `${name} changes the store; this connection is read-only` : `Unknown tool: ${name}`);
      }
      try {
        if (name === 'list_stores') return textResult(id, { stores: ctx.stores, scope: ctx.scope });
        const dbName = storeFor(ctx, args);
        const data = name === 'ask_agent'
          ? await askAgent(ctx, dbName, args)
          : await runStoreTool(ctx.dbFor(dbName), name, args, { usersDb: ctx.usersDb, dbName, by: 'mcp' });
        ctx.onCall?.(name);
        return textResult(id, data);
      } catch (err) {
        return errorResult(id, err.message);
      }
    }
    case 'prompts/list':
      return ok(id, {
        prompts: SKILLS.map((s) => ({
          name: s.name, title: s.title, description: s.description,
          arguments: ctx.multi ? [{ name: 'store', description: `Which store: ${ctx.stores.join(', ')}`, required: true }, ...(s.arguments || [])] : s.arguments,
        })),
      });
    case 'prompts/get': {
      const skill = SKILLS.find((s) => s.name === params.name);
      if (!skill) return fail(id, -32602, `Unknown prompt: ${params.name}`);
      const args = params.arguments || {};
      const messages = skillMessages(skill.name, args);
      if (ctx.multi && args.store && ctx.stores.includes(args.store) && messages[0]?.content?.type === 'text') {
        messages[0] = { ...messages[0], content: { ...messages[0].content, text: `Store: ${args.store} (pass it as \`store\` to every tool).\n\n${messages[0].content.text}` } };
      }
      return ok(id, { description: skill.description, messages });
    }
    case 'resources/list':
      return ok(id, { resources: [] });
    case 'resources/templates/list':
      return ok(id, { resourceTemplates: [] });
    default:
      return fail(id, -32601, `Method not found: ${method}`);
  }
}

// Returns { status, body }: body null means 202 Accepted with no content.
// ctx: { stores, dbFor(name), usersDb, scope, onCall } (or the old { db, dbName }).
export async function handleMcpRequest(payload, rawCtx) {
  const ctx = normalize(rawCtx);
  if (Array.isArray(payload)) {
    const out = (await Promise.all(payload.map((m) => handleOne(m, ctx)))).filter(Boolean);
    return out.length ? { status: 200, body: out } : { status: 202, body: null };
  }
  const res = await handleOne(payload, ctx);
  return res ? { status: 200, body: res } : { status: 202, body: null };
}
