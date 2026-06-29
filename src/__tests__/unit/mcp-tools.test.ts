/**
 * MCP Tools — unit tests via InMemoryTransport
 *
 * All external I/O (Qdrant, FastEmbed, PDF, fs) is mocked so these tests run
 * instantly without any infrastructure.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'

// ── Mock all external services ────────────────────────────────────────────────

vi.mock('fs', () => ({
  existsSync: vi.fn().mockReturnValue(true),
}))

vi.mock('../../qdrant/client.js', () => ({
  qdrant: () => ({
    collectionExists: vi.fn().mockResolvedValue({ exists: true }),
  }),
}))

vi.mock('../../qdrant/store.js', () => ({
  semanticSearch: vi.fn(),
  listSources: vi.fn(),
  ensureCollection: vi.fn(),
  upsertChunks: vi.fn(),
  deleteBySource: vi.fn(),
}))

vi.mock('../../embeddings/embedder.js', () => ({
  embedQuery: vi.fn(),
  embedDocuments: vi.fn(),
}))

vi.mock('../../indexer/indexer.js', () => ({
  indexFile: vi.fn(),
}))

import { existsSync } from 'fs'
import { semanticSearch, listSources } from '../../qdrant/store.js'
import { embedQuery } from '../../embeddings/embedder.js'
import { indexFile } from '../../indexer/indexer.js'
import { createMcpServer } from '../../server.js'

const mockExistsSync = vi.mocked(existsSync)
const mockSearch = vi.mocked(semanticSearch)
const mockListSources = vi.mocked(listSources)
const mockEmbedQuery = vi.mocked(embedQuery)
const mockIndexFile = vi.mocked(indexFile)

// ── Helper: spin up an in-memory MCP client connected to a fresh server ───────

async function createClient(): Promise<{ client: Client; cleanup: () => Promise<void> }> {
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  const server = createMcpServer()
  await server.connect(serverTransport)

  const client = new Client({ name: 'test-client', version: '1.0.0' })
  await client.connect(clientTransport)

  const cleanup = async () => {
    await client.close()
  }

  return { client, cleanup }
}

// ── Helper: extract the text content from a tool result ───────────────────────

function getText(result: Awaited<ReturnType<Client['callTool']>>): string {
  const content = result.content as Array<Record<string, unknown>>
  const first = content[0]
  if (first && typeof first['text'] === 'string') return first['text']
  return ''
}

// ─────────────────────────────────────────────────────────────────────────────

describe('Tool: list_indexed_documents', () => {
  let client: Client
  let cleanup: () => Promise<void>

  beforeEach(async () => {
    vi.clearAllMocks()
    mockExistsSync.mockReturnValue(true)
    ;({ client, cleanup } = await createClient())
  })

  afterEach(() => cleanup())

  it('is listed in the server tool manifest', async () => {
    const { tools } = await client.listTools()
    const names = tools.map((t) => t.name)
    expect(names).toContain('list_indexed_documents')
  })

  it('returns a no-documents message when the store is empty', async () => {
    mockListSources.mockResolvedValue([])
    const result = await client.callTool({ name: 'list_indexed_documents', arguments: {} })
    expect(getText(result)).toMatch(/no documents/i)
  })

  it('returns the list of documents when the store has entries', async () => {
    mockListSources.mockResolvedValue(['report.pdf', 'notes.pdf'])
    const result = await client.callTool({ name: 'list_indexed_documents', arguments: {} })
    const text = getText(result)
    expect(text).toContain('report.pdf')
    expect(text).toContain('notes.pdf')
    expect(text).toContain('2') // count
  })
})

describe('Tool: semantic_search', () => {
  let client: Client
  let cleanup: () => Promise<void>

  beforeEach(async () => {
    vi.clearAllMocks()
    mockExistsSync.mockReturnValue(true)
    mockEmbedQuery.mockResolvedValue([0.1, 0.2, 0.3])
    ;({ client, cleanup } = await createClient())
  })

  afterEach(() => cleanup())

  it('is listed in the server tool manifest', async () => {
    const { tools } = await client.listTools()
    expect(tools.map((t) => t.name)).toContain('semantic_search')
  })

  it('returns a no-results message when search finds nothing', async () => {
    mockSearch.mockResolvedValue([])
    const result = await client.callTool({
      name: 'semantic_search',
      arguments: { query: 'unknown topic' },
    })
    expect(getText(result)).toMatch(/no results/i)
  })

  it('returns formatted hits with score and source', async () => {
    mockSearch.mockResolvedValue([
      { score: 0.95, text: 'Relevant passage here.', source: 'report.pdf', chunkIndex: 2 },
    ])
    const result = await client.callTool({
      name: 'semantic_search',
      arguments: { query: 'relevant topic', limit: 3 },
    })
    const text = getText(result)
    expect(text).toContain('0.9500')
    expect(text).toContain('report.pdf')
    expect(text).toContain('Relevant passage here.')
  })

  it('passes limit to the search function', async () => {
    mockSearch.mockResolvedValue([])
    await client.callTool({ name: 'semantic_search', arguments: { query: 'test', limit: 7 } })
    expect(mockSearch).toHaveBeenCalledWith(expect.any(Array), 7, undefined)
  })

  it('passes source filter when provided', async () => {
    mockSearch.mockResolvedValue([])
    await client.callTool({
      name: 'semantic_search',
      arguments: { query: 'test', source: 'notes.pdf' },
    })
    expect(mockSearch).toHaveBeenCalledWith(expect.any(Array), expect.any(Number), 'notes.pdf')
  })

  it('embeds the query before searching', async () => {
    mockSearch.mockResolvedValue([])
    await client.callTool({ name: 'semantic_search', arguments: { query: 'my query' } })
    expect(mockEmbedQuery).toHaveBeenCalledWith('my query')
    expect(mockSearch).toHaveBeenCalledWith([0.1, 0.2, 0.3], expect.any(Number), undefined)
  })
})

describe('Tool: index_document', () => {
  let client: Client
  let cleanup: () => Promise<void>

  beforeEach(async () => {
    vi.clearAllMocks()
    mockExistsSync.mockReturnValue(true)
    mockIndexFile.mockResolvedValue(12)
    ;({ client, cleanup } = await createClient())
  })

  afterEach(() => cleanup())

  it('is listed in the server tool manifest', async () => {
    const { tools } = await client.listTools()
    expect(tools.map((t) => t.name)).toContain('index_document')
  })

  it('returns an error when the file does not exist', async () => {
    mockExistsSync.mockReturnValue(false)
    const result = await client.callTool({
      name: 'index_document',
      arguments: { path: '/nonexistent/report.pdf' },
    })
    expect(result.isError).toBe(true)
    expect(getText(result)).toMatch(/not found/i)
  })

  it('returns an error when path is not a PDF', async () => {
    const result = await client.callTool({
      name: 'index_document',
      arguments: { path: '/docs/spreadsheet.xlsx' },
    })
    expect(result.isError).toBe(true)
    expect(getText(result)).toMatch(/not a pdf/i)
  })

  it('indexes a PDF and returns a success response with chunk count', async () => {
    const result = await client.callTool({
      name: 'index_document',
      arguments: { path: '/docs/report.pdf' },
    })
    expect(result.isError).toBeFalsy()
    const text = getText(result)
    expect(text).toContain('12')
    expect(text).toContain('report.pdf')
  })

  it('calls indexFile with the resolved file path and a progress callback', async () => {
    await client.callTool({
      name: 'index_document',
      arguments: { path: '/docs/manual.pdf' },
    })
    expect(mockIndexFile).toHaveBeenCalledOnce()
    const [calledPath, calledProgress] = mockIndexFile.mock.calls[0]!
    expect(calledPath).toMatch(/manual\.pdf$/)
    expect(typeof calledProgress).toBe('function')
  })
})

describe('MCP server manifest', () => {
  it('registers exactly 3 tools', async () => {
    const { client, cleanup } = await createClient()
    const { tools } = await client.listTools()
    expect(tools).toHaveLength(3)
    await cleanup()
  })

  it('every tool has a name, description and inputSchema', async () => {
    const { client, cleanup } = await createClient()
    const { tools } = await client.listTools()
    for (const tool of tools) {
      expect(tool.name).toBeTruthy()
      expect(tool.description).toBeTruthy()
      expect(tool.inputSchema).toBeDefined()
    }
    await cleanup()
  })
})
