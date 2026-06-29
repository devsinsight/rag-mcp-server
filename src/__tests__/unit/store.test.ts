import { describe, it, expect, vi, beforeEach } from 'vitest'

// ── mock the Qdrant client singleton ─────────────────────────────────────────
const mockClient = {
  collectionExists: vi.fn(),
  createCollection: vi.fn(),
  createPayloadIndex: vi.fn(),
  upsert: vi.fn(),
  search: vi.fn(),
  scroll: vi.fn(),
  delete: vi.fn(),
}

vi.mock('../../qdrant/client.js', () => ({
  qdrant: () => mockClient,
}))

import {
  ensureCollection,
  upsertChunks,
  semanticSearch,
  listSources,
  deleteBySource,
  type ChunkRecord,
} from '../../qdrant/store.js'

// Reset call history before every test to avoid cross-test contamination
beforeEach(() => {
  vi.clearAllMocks()
  mockClient.upsert.mockResolvedValue({})
  mockClient.createCollection.mockResolvedValue({})
  mockClient.createPayloadIndex.mockResolvedValue({})
  mockClient.search.mockResolvedValue([])
  mockClient.scroll.mockResolvedValue({ points: [], next_page_offset: null })
  mockClient.delete.mockResolvedValue({})
})

const makeChunk = (overrides: Partial<ChunkRecord> = {}): ChunkRecord => ({
  vector: [0.1, 0.2, 0.3],
  text: 'sample text',
  source: 'doc.pdf',
  chunkIndex: 0,
  totalChunks: 1,
  ...overrides,
})

describe('ensureCollection', () => {
  it('creates the collection when it does not exist', async () => {
    mockClient.collectionExists.mockResolvedValue({ exists: false })

    await ensureCollection()

    expect(mockClient.createCollection).toHaveBeenCalledOnce()
    expect(mockClient.createPayloadIndex).toHaveBeenCalledOnce()
  })

  it('skips creation when the collection already exists', async () => {
    mockClient.collectionExists.mockResolvedValue({ exists: true })

    await ensureCollection()

    expect(mockClient.createCollection).not.toHaveBeenCalled()
  })
})

describe('upsertChunks', () => {
  it('does nothing for an empty array', async () => {
    await upsertChunks([])
    expect(mockClient.upsert).not.toHaveBeenCalled()
  })

  it('upserts a single batch when chunks <= 64', async () => {
    const chunks = Array.from({ length: 10 }, (_, i) => makeChunk({ chunkIndex: i }))
    await upsertChunks(chunks)
    expect(mockClient.upsert).toHaveBeenCalledOnce()
  })

  it('splits into multiple batches when chunks > 64', async () => {
    // 64 + 64 + 2 = 130 items → 3 upsert calls
    const chunks = Array.from({ length: 130 }, (_, i) => makeChunk({ chunkIndex: i }))
    await upsertChunks(chunks)
    expect(mockClient.upsert).toHaveBeenCalledTimes(3)
  })

  it('maps chunk fields to qdrant point payload', async () => {
    await upsertChunks([makeChunk({ text: 'hello', source: 'a.pdf', chunkIndex: 2 })])

    const call = mockClient.upsert.mock.calls[0]!
    const point = call[1].points[0]
    expect(point.payload).toMatchObject({ text: 'hello', source: 'a.pdf', chunkIndex: 2 })
    expect(point.vector).toEqual([0.1, 0.2, 0.3])
    expect(typeof point.id).toBe('string')
  })
})

describe('semanticSearch', () => {
  it('maps qdrant results to SearchHit', async () => {
    mockClient.search.mockResolvedValue([
      { score: 0.9, payload: { text: 'hello', source: 'a.pdf', chunkIndex: 1 } },
    ])

    const hits = await semanticSearch([0.1, 0.2, 0.3], 5)
    expect(hits).toHaveLength(1)
    expect(hits[0]).toEqual({ score: 0.9, text: 'hello', source: 'a.pdf', chunkIndex: 1 })
  })

  it('passes source filter when provided', async () => {
    await semanticSearch([0.1], 5, 'report.pdf')

    const call = mockClient.search.mock.calls[0]!
    expect(call[1].filter).toMatchObject({
      must: [{ key: 'source', match: { value: 'report.pdf' } }],
    })
  })

  it('omits the filter when no source is given', async () => {
    await semanticSearch([0.1], 5)
    const call = mockClient.search.mock.calls[0]!
    expect(call[1].filter).toBeUndefined()
  })

  it('returns empty array when qdrant returns no results', async () => {
    const hits = await semanticSearch([0.1], 5)
    expect(hits).toEqual([])
  })

  it('handles missing payload fields gracefully', async () => {
    mockClient.search.mockResolvedValue([{ score: 0.5, payload: null }])
    const hits = await semanticSearch([0.1], 5)
    expect(hits[0]).toEqual({ score: 0.5, text: '', source: '', chunkIndex: 0 })
  })
})

describe('listSources', () => {
  it('returns a sorted, deduplicated list of sources', async () => {
    mockClient.scroll.mockResolvedValueOnce({
      points: [
        { payload: { source: 'z.pdf' } },
        { payload: { source: 'a.pdf' } },
        { payload: { source: 'z.pdf' } }, // duplicate
      ],
      next_page_offset: null,
    })

    const sources = await listSources()
    expect(sources).toEqual(['a.pdf', 'z.pdf'])
  })

  it('paginates until next_page_offset is null', async () => {
    mockClient.scroll
      .mockResolvedValueOnce({
        points: [{ payload: { source: 'page1.pdf' } }],
        next_page_offset: 100,
      })
      .mockResolvedValueOnce({
        points: [{ payload: { source: 'page2.pdf' } }],
        next_page_offset: null,
      })

    const sources = await listSources()
    expect(sources).toEqual(['page1.pdf', 'page2.pdf'])
    expect(mockClient.scroll).toHaveBeenCalledTimes(2)
  })

  it('returns empty array when no documents are indexed', async () => {
    expect(await listSources()).toEqual([])
  })
})

describe('deleteBySource', () => {
  it('calls qdrant delete with the correct source filter', async () => {
    await deleteBySource('old.pdf')

    expect(mockClient.delete).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        filter: { must: [{ key: 'source', match: { value: 'old.pdf' } }] },
      }),
    )
  })
})
