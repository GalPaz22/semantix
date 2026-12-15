// The same MCP endpoint with the token in the path, for clients that cannot send
// an Authorization header (claude.ai custom connectors). Treat the URL as a secret.
import { handleMcpHttp, methodNotAllowed } from '/lib/store-brain/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function POST(request, { params }) {
  return handleMcpHttp(request, params?.token);
}

export const GET = methodNotAllowed;
