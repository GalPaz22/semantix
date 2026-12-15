// The same MCP endpoint with the token in the path, for clients that cannot send
// an Authorization header (claude.ai custom connectors). Treat the URL as a secret.
import { handleMcpHttp } from '../route';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function POST(request, { params }) {
  return handleMcpHttp(request, params?.token);
}

export async function GET() {
  return new Response(JSON.stringify({ error: 'Use POST (MCP Streamable HTTP).' }), { status: 405, headers: { 'Content-Type': 'application/json', Allow: 'POST' } });
}
