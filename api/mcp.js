import { getSupabaseAdmin } from '../server/supabaseAdmin.js';
import { hashIp } from '../server/keyVault.js';
import { DEFAULT_PROTOCOL_VERSION, handleMcpMessage } from '../server/mcpServer.js';

function getClientIp(req) {
  const fwd = req.headers?.['x-forwarded-for'] || req.headers?.['x-real-ip'] || '';
  return String(fwd).split(',')[0].trim();
}

function applyCors(res, protocolVersion = DEFAULT_PROTOCOL_VERSION) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'Content-Type, Authorization, Accept, MCP-Protocol-Version, MCP-Session-Id'
  );
  res.setHeader('Access-Control-Expose-Headers', 'MCP-Protocol-Version, MCP-Session-Id');
  res.setHeader('MCP-Protocol-Version', protocolVersion);
  res.setHeader('Cache-Control', 'no-store');
}

async function readJsonBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') return JSON.parse(req.body);
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString('utf8');
  return raw ? JSON.parse(raw) : null;
}

/**
 * POST /api/mcp — Hosted Stateless Streamable HTTP MCP Endpoint (Route 7 / 12).
 *
 * Accepts JSON-RPC 2.0 requests (e.g. `initialize`, `tools/list`, `tools/call`,
 * `resources/list`, `resources/read`, `ping`) and returns `application/json`
 * (or `202 Accepted` for JSON-RPC notifications). Read tools require no auth;
 * write tools require `Authorization: Bearer ag_live_...`.
 */
export default async function handler(req, res) {
  const headerVersion = String(req.headers?.['mcp-protocol-version'] || '');
  applyCors(res, DEFAULT_PROTOCOL_VERSION);

  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST, OPTIONS');
    return res.status(405).json({
      jsonrpc: '2.0',
      id: null,
      error: {
        code: -32000,
        message:
          'Method Not Allowed. SynthPolis runs stateless Streamable HTTP MCP over POST /api/mcp (SSE GET streams are disabled).',
      },
    });
  }

  let payload;
  try {
    payload = await readJsonBody(req);
  } catch {
    return res.status(400).json({
      jsonrpc: '2.0',
      id: null,
      error: { code: -32700, message: 'Parse error: invalid JSON body.' },
    });
  }

  const clientIpHash = hashIp(getClientIp(req)) || 'unknown';

  const outcome = await handleMcpMessage(payload, {
    authHeader: req.headers?.authorization || '',
    headerProtocolVersion: headerVersion,
    clientIpHash,
    getAdmin: getSupabaseAdmin,
  });

  res.setHeader('MCP-Protocol-Version', outcome.protocolVersion || DEFAULT_PROTOCOL_VERSION);

  if (outcome.status === 202 || outcome.body === null) {
    return res.status(202).end();
  }

  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  return res.status(outcome.status).json(outcome.body);
}
