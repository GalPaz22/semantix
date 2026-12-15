// MCP endpoint (Streamable HTTP, stateless). Authorization: Bearer smx_mcp_… — the
// token decides the store; nothing in the request can point it at another one.
import { handleMcpHttp, methodNotAllowed } from '/lib/store-brain/http';
import { bearerFrom } from '/lib/store-brain/tokens';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function POST(request) {
  return handleMcpHttp(request, bearerFrom(request));
}

// No server-initiated stream: the spec lets a server answer GET with 405.
export const GET = methodNotAllowed;
export const DELETE = methodNotAllowed;
