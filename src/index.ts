import 'dotenv/config'
import { randomUUID } from 'crypto'
import { Hono } from 'hono'
import { cors } from 'hono/cors'
import { logger } from 'hono/logger'
import { serve } from '@hono/node-server'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { isInitializeRequest } from '@modelcontextprotocol/sdk/types.js'
import { toFetchResponse, toReqRes } from 'fetch-to-node'
import { ensureCollection } from './qdrant/store.js'
import { createMcpServer } from './server.js'
import { config } from './config.js'

const app = new Hono()

// Per-session transport registry
const sessions = new Map<string, StreamableHTTPServerTransport>()

app.use('*', logger())
app.use('*', cors({ origin: '*', allowMethods: ['GET', 'POST', 'DELETE', 'OPTIONS'] }))

// ─── Health ────────────────────────────────────────────────────────────────────

app.get('/health', (c) =>
  c.json({
    status: 'ok',
    sessions: sessions.size,
    qdrant: config.qdrant.url,
    collection: config.qdrant.collection,
  }),
)

// ─── MCP — POST (client messages + session initialisation) ─────────────────────

app.post('/mcp', async (c) => {
  const sessionId = c.req.header('mcp-session-id')
  let body: unknown

  try {
    body = await c.req.json()
  } catch {
    return c.json({ error: 'Invalid JSON body' }, 400)
  }

  // Reconstruct a fresh Request so fetch-to-node gets an unread ReadableStream.
  // We can't pass c.req.raw directly — c.req.json() already consumed it.
  const freshReq = new Request(c.req.url, {
    method: 'POST',
    headers: c.req.raw.headers,
    body: JSON.stringify(body),
  })
  const { req, res } = toReqRes(freshReq)

  // ── Existing session ─────────────────────────────────────────────────────────
  if (sessionId && sessions.has(sessionId)) {
    const transport = sessions.get(sessionId)!
    await transport.handleRequest(req, res, body)
    return toFetchResponse(res)
  }

  // ── Reject non-initialisation requests without a valid session ───────────────
  if (sessionId && !sessions.has(sessionId)) {
    return c.json({ error: 'Session not found or expired' }, 404)
  }

  // ── New session (must be an initialise request) ──────────────────────────────
  if (!isInitializeRequest(body)) {
    return c.json({ error: 'First request must be an MCP initialize request' }, 400)
  }

  const id = randomUUID()
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: () => id,
    onsessioninitialized: (sid) => {
      sessions.set(sid, transport)
    },
  })

  // Clean up when the client disconnects
  transport.onclose = () => {
    sessions.delete(id)
  }

  const server = createMcpServer()
  await server.connect(transport)

  await transport.handleRequest(req, res, body)
  return toFetchResponse(res)
})

// ─── MCP — GET (SSE stream for server-to-client notifications) ─────────────────

app.get('/mcp', async (c) => {
  const sessionId = c.req.header('mcp-session-id')

  if (!sessionId || !sessions.has(sessionId)) {
    return c.json({ error: 'Session not found or expired' }, 404)
  }

  const { req, res } = toReqRes(c.req.raw)
  await sessions.get(sessionId)!.handleRequest(req, res)
  return toFetchResponse(res)
})

// ─── MCP — DELETE (explicit session teardown) ──────────────────────────────────

app.delete('/mcp', async (c) => {
  const sessionId = c.req.header('mcp-session-id')

  if (sessionId) {
    const transport = sessions.get(sessionId)
    if (transport) {
      await transport.close()
      sessions.delete(sessionId)
    }
  }

  return new Response(null, { status: 204 })
})

// ─── Startup ───────────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  console.log('Connecting to Qdrant and ensuring collection...')
  await ensureCollection()
  console.log(`Collection "${config.qdrant.collection}" ready`)

  serve({ fetch: app.fetch, port: config.port }, ({ port }) => {
    console.log('')
    console.log(`RAG MCP Server listening on http://localhost:${port}`)
    console.log(`  MCP endpoint  → http://localhost:${port}/mcp`)
    console.log(`  Health check  → http://localhost:${port}/health`)
    console.log('')
    console.log('Tools available:')
    console.log('  • index_document         — upload and index a PDF file')
    console.log('  • semantic_search        — search indexed documents')
    console.log('  • list_indexed_documents — list all indexed documents')
  })
}

main().catch((err) => {
  console.error('Fatal startup error:', err)
  process.exit(1)
})
