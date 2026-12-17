// A stateless MCP server (Streamable HTTP, JSON responses) over the store tools.
// One request in, one JSON-RPC response out; no sessions, so it runs on Vercel.
import { TOOL_LIST, runStoreTool } from './registry.js';
import { SKILLS, skillMessages, AGENT_GUIDE } from './skills.js';

export const SUPPORTED_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'];
const SERVER_INFO = { name: 'semantix-store-brain', title: 'Semantix store brain', version: '1.0.0' };

const ok = (id, result) => ({ jsonrpc: '2.0', id, result });
const fail = (id, code, message) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } });

async function handleOne(msg, ctx) {
  if (!msg || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') return fail(msg?.id, -32600, 'Invalid request');
  const { id, method, params = {} } = msg;
  const isNotification = id === undefined || id === null;
  if (isNotification) return null; // notifications/initialized, cancelled, …: nothing to answer

  switch (method) {
    case 'initialize': {
      const asked = params.protocolVersion;
      return ok(id, {
        protocolVersion: SUPPORTED_VERSIONS.includes(asked) ? asked : SUPPORTED_VERSIONS[0],
        capabilities: { tools: { listChanged: false }, prompts: { listChanged: false } },
        serverInfo: { ...SERVER_INFO, title: `${SERVER_INFO.title}: ${ctx.dbName}` },
        instructions: `${AGENT_GUIDE}\n\nStore: ${ctx.dbName}. Start with store_snapshot.`,
      });
    }
    case 'ping':
      return ok(id, {});
    case 'tools/list':
      return ok(id, { tools: TOOL_LIST.map(({ write, ...t }) => ({ ...t, annotations: write ? { readOnlyHint: false, destructiveHint: t.name !== 'propose_action', idempotentHint: true, openWorldHint: false } : { readOnlyHint: true, openWorldHint: t.name === 'meta_ads' || t.name === 'messaging' } })) });
    case 'tools/call': {
      const { name, arguments: args = {} } = params;
      if (!TOOL_LIST.some((t) => t.name === name)) return fail(id, -32602, `Unknown tool: ${name}`);
      try {
        const data = await runStoreTool(ctx.db, name, args, { usersDb: ctx.usersDb, dbName: ctx.dbName, by: 'mcp' });
        ctx.onCall?.(name);
        return ok(id, { content: [{ type: 'text', text: JSON.stringify(data) }], structuredContent: Array.isArray(data) ? { items: data } : data, isError: false });
      } catch (err) {
        return ok(id, { content: [{ type: 'text', text: `Error: ${err.message}` }], isError: true });
      }
    }
    case 'prompts/list':
      return ok(id, { prompts: SKILLS.map((s) => ({ name: s.name, title: s.title, description: s.description, arguments: s.arguments })) });
    case 'prompts/get': {
      const skill = SKILLS.find((s) => s.name === params.name);
      if (!skill) return fail(id, -32602, `Unknown prompt: ${params.name}`);
      return ok(id, { description: skill.description, messages: skillMessages(skill.name, params.arguments || {}) });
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
export async function handleMcpRequest(payload, ctx) {
  if (Array.isArray(payload)) {
    const out = (await Promise.all(payload.map((m) => handleOne(m, ctx)))).filter(Boolean);
    return out.length ? { status: 200, body: out } : { status: 202, body: null };
  }
  const res = await handleOne(payload, ctx);
  return res ? { status: 200, body: res } : { status: 202, body: null };
}
