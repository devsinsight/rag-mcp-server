import { describe, it, expect, vi, beforeEach } from 'vitest'

// ── mock all I/O dependencies ─────────────────────────────────────────────────
vi.mock('fs/promises', () => ({
  readdir: vi.fn(),
}))

vi.mock('../../indexer/pdf.js', () => ({
  extractPdfText: vi.fn(),
}))

vi.mock('../../indexer/chunker.js', () => ({
  chunkText: vi.fn(),
}))

vi.mock('../../embeddings/embedder.js', () => ({
  embedDocuments: vi.fn(),
}))

vi.mock('../../qdrant/store.js', () => ({
  upsertChunks: vi.fn(),
  deleteBySource: vi.fn(),
}))

import { readdir } from 'fs/promises'
import { extractPdfText } from '../../indexer/pdf.js'
import { chunkText } from '../../indexer/chunker.js'
import { embedDocuments } from '../../embeddings/embedder.js'
import { upsertChunks, deleteBySource } from '../../qdrant/store.js'
import { indexDirectory, indexFile } from '../../indexer/indexer.js'

const mockReaddir = vi.mocked(readdir)
const mockExtract = vi.mocked(extractPdfText)
const mockChunk = vi.mocked(chunkText)
const mockEmbed = vi.mocked(embedDocuments)
const mockUpsert = vi.mocked(upsertChunks)
const mockDelete = vi.mocked(deleteBySource)

function setupHappyPath() {
  mockExtract.mockResolvedValue({ text: 'document content', pageCount: 3 })
  mockChunk.mockReturnValue([
    { text: 'chunk one', index: 0 },
    { text: 'chunk two', index: 1 },
  ])
  mockEmbed.mockResolvedValue([[0.1, 0.2], [0.3, 0.4]])
  mockUpsert.mockResolvedValue(undefined)
  mockDelete.mockResolvedValue(undefined)
}

describe('indexFile', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    setupHappyPath()
  })

  it('deletes stale chunks before re-indexing', async () => {
    await indexFile('/docs/report.pdf')
    expect(mockDelete).toHaveBeenCalledWith('report.pdf')
  })

  it('extracts text from the given file', async () => {
    await indexFile('/docs/report.pdf')
    expect(mockExtract).toHaveBeenCalledWith('/docs/report.pdf')
  })

  it('chunks the extracted text', async () => {
    await indexFile('/docs/report.pdf')
    expect(mockChunk).toHaveBeenCalledWith('document content', expect.any(Number), expect.any(Number))
  })

  it('embeds all chunk texts', async () => {
    await indexFile('/docs/report.pdf')
    expect(mockEmbed).toHaveBeenCalledWith(['chunk one', 'chunk two'])
  })

  it('upserts chunks with vectors and metadata', async () => {
    await indexFile('/docs/report.pdf')
    const [payload] = mockUpsert.mock.calls[0]!
    expect(payload).toHaveLength(2)
    expect(payload[0]).toMatchObject({
      text: 'chunk one',
      source: 'report.pdf',
      chunkIndex: 0,
      totalChunks: 2,
      vector: [0.1, 0.2],
    })
  })

  it('returns the number of chunks indexed', async () => {
    const count = await indexFile('/docs/report.pdf')
    expect(count).toBe(2)
  })

  it('returns 0 and skips upsert when document has no chunks', async () => {
    mockChunk.mockReturnValue([])
    const count = await indexFile('/docs/empty.pdf')
    expect(count).toBe(0)
    expect(mockUpsert).not.toHaveBeenCalled()
  })
})

describe('indexDirectory', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    setupHappyPath()
  })

  it('throws when directory cannot be read', async () => {
    mockReaddir.mockRejectedValue(new Error('ENOENT'))
    await expect(indexDirectory('/missing')).rejects.toThrow('Cannot read directory')
  })

  it('only processes .pdf files, ignoring others', async () => {
    mockReaddir.mockResolvedValue([
      'report.pdf', 'notes.txt', 'image.png', 'data.PDF',
    ] as unknown as Awaited<ReturnType<typeof readdir>>)

    const result = await indexDirectory('/docs')
    // report.pdf and data.PDF
    expect(result.indexed).toHaveLength(2)
    expect(mockExtract).toHaveBeenCalledTimes(2)
  })

  it('returns all indexed filenames and total chunk count', async () => {
    mockReaddir.mockResolvedValue(['a.pdf', 'b.pdf'] as unknown as Awaited<ReturnType<typeof readdir>>)

    const result = await indexDirectory('/docs')
    expect(result.indexed).toEqual(['a.pdf', 'b.pdf'])
    expect(result.totalChunks).toBe(4) // 2 chunks per file × 2 files
    expect(result.errors).toHaveLength(0)
  })

  it('continues processing other files when one fails', async () => {
    mockReaddir.mockResolvedValue(['good.pdf', 'bad.pdf', 'also-good.pdf'] as unknown as Awaited<ReturnType<typeof readdir>>)
    mockExtract
      .mockResolvedValueOnce({ text: 'ok', pageCount: 1 })
      .mockRejectedValueOnce(new Error('parse error'))
      .mockResolvedValueOnce({ text: 'ok', pageCount: 1 })

    const result = await indexDirectory('/docs')
    expect(result.indexed).toEqual(['good.pdf', 'also-good.pdf'])
    expect(result.errors).toHaveLength(1)
    expect(result.errors[0]).toMatchObject({ file: 'bad.pdf', error: expect.stringContaining('parse error') })
  })

  it('returns empty results for a directory with no PDFs', async () => {
    mockReaddir.mockResolvedValue(['readme.txt', 'image.jpg'] as unknown as Awaited<ReturnType<typeof readdir>>)
    const result = await indexDirectory('/docs')
    expect(result.indexed).toHaveLength(0)
    expect(result.totalChunks).toBe(0)
  })
})
