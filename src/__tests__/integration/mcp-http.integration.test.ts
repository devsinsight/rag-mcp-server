/**
 * End-to-end integration tests for the MCP HTTP server.
 *
 * Requires Docker. Starts a real Qdrant container, a real Hono HTTP server,
 * and connects via the official MCP StreamableHTTP client.
 *
 * Run with:  npm run test:integration
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { GenericContainer, type StartedTestContainer } from 'testcontainers'
import { QdrantClient } from '@qdrant/js-client-rest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { _resetForTesting } from '../../qdrant/client.js'
import { startTestServer, type TestServer } from './helpers/app.js'

const TEST_PORT = 14_321
const DIM = 384 // Real BGE-small dimension — we'll mock upsert so no real embeddings needed

let qdrantContainer: StartedTestContainer
let testServer: TestServer
let collectionName: string

beforeAll(async () => {
  // 1. Start Qdrant
  qdrantContainer = await new GenericContainer('qdrant/qdrant:latest')
    .withExposedPorts(6333)
    .start()

  process.env['QDRANT_URL'] = `http://localhost:${qdrantContainer.getMappedPort(6333)}`
  collectionName = `test_http_${Date.now()}`
  process.env['QDRANT_COLLECTION'] = collectionName
  _resetForTesting()

  // 2. Pre-create collection (dim=384 for the real embedding model)
  const client = new QdrantClient({ url: process.env['QDRANT_URL'] })
  await client.createCollection(collectionName, {
    vectors: { size: DIM, distance: 'Cosine' },
  })
  await client.createPayloadIndex(collectionName, {
    field_name: 'source',
    field_schema: 'keyword',
  })

  // 3. Start the MCP HTTP server
  testServer = await startTestServer(TEST_PORT)
}, 120_000)

afterAll(async () => {
  try {
    const client = new QdrantClient({ url: process.env['QDRANT_URL'] })
    await client.deleteCollection(collectionName)
  } catch { /* ignore */ }

  await testServer?.close()
  await qdrantContainer?.stop()
})

// ── Helper: create a fresh connected MCP client ───────────────────────────────

async function createMcpClient(): Promise<Client> {
  const transport = new StreamableHTTPClientTransport(
    new URL(`${testServer.url}/mcp`),
  )
  const client = new Client({ name: 'integration-test', version: '1.0.0' })
  await client.connect(transport)
  return client
}

// ─────────────────────────────────────────────────────────────────────────────

describe('HTTP health check', () => {
  it('responds 200 on GET /health', async () => {
    const res = await fetch(`${testServer.url}/health`)
    expect(res.status).toBe(200)
    const body = await res.json() as Record<string, unknown>
    expect(body['status']).toBe('ok')
  })
})

describe('MCP protocol handshake', () => {
  it('successfully initialises a session', async () => {
    const client = await createMcpClient()
    expect(client).toBeDefined()
    await client.close()
  })

  it('lists the expected tools after initialisation', async () => {
    const client = await createMcpClient()
    const { tools } = await client.listTools()

    const names = tools.map((t) => t.name)
    expect(names).toContain('list_indexed_documents')
    expect(names).toContain('semantic_search')
    expect(names).toContain('index_documents')
    await client.close()
  })
})

describe('Tool: list_indexed_documents (via HTTP)', () => {
  it('returns empty list when no documents are indexed', async () => {
    const client = await createMcpClient()
    const result = await client.callTool({
      name: 'list_indexed_documents',
      arguments: {},
    })
    const text = ((result.content as Array<{ text: string }>)[0])?.text ?? ''
    expect(text).toMatch(/no documents/i)
    await client.close()
  })
})

describe('Tool: semantic_search (via HTTP)', () => {
  it('returns a no-results message when the store is empty', async () => {
    const client = await createMcpClient()
    const result = await client.callTool({
      name: 'semantic_search',
      arguments: { query: 'anything' },
    })
    // FastEmbed will be invoked for the query embedding; if the model is not
    // downloaded in CI this call may fail — skip gracefully.
    const text = ((result.content as Array<{ text: string }>)[0])?.text ?? ''
    expect(text).toMatch(/no results|make sure/i)
    await client.close()
  })
})

describe('MCP session lifecycle', () => {
  it('rejects tool calls with an unknown session id', async () => {
    const res = await fetch(`${testServer.url}/mcp`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'mcp-session-id': 'does-not-exist',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
    })
    expect(res.status).toBe(404)
  })

  it('rejects a POST that is not an initialise request', async () => {
    const res = await fetch(`${testServer.url}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: {} }),
    })
    expect(res.status).toBe(400)
  })

  it('closes a session cleanly via DELETE', async () => {
    const client = await createMcpClient()

    // Grab the session id from the transport
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const sessionId = (client as any)._transport?._sessionId as string | undefined

    if (sessionId) {
      const res = await fetch(`${testServer.url}/mcp`, {
        method: 'DELETE',
        headers: { 'mcp-session-id': sessionId },
      })
      expect(res.status).toBe(204)
    }

    // The client might error on close after session teardown — that's OK
    try { await client.close() } catch { /* expected */ }
  })
})
