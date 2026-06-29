import { describe, it, expect, vi, beforeEach } from 'vitest'

// vi.hoisted ensures these variables are available when vi.mock factories run
const { mockPassageEmbed, mockQueryEmbed } = vi.hoisted(() => ({
  mockPassageEmbed: vi.fn(),
  mockQueryEmbed: vi.fn(),
}))

vi.mock('fastembed', () => ({
  EmbeddingModel: { BGESmallENV15: 'BAAI/bge-small-en-v1.5' },
  FlagEmbedding: {
    init: vi.fn().mockResolvedValue({
      passageEmbed: mockPassageEmbed,
      queryEmbed: mockQueryEmbed,
    }),
  },
}))

import { embedDocuments, embedQuery } from '../../embeddings/embedder.js'

// Helper: create a fake async-generator that yields one batch of Float32Arrays
function fakePassageEmbed(texts: string[]) {
  const batch = texts.map(() => new Float32Array([0.1, 0.2, 0.3]))
  return (async function* () { yield batch })()
}

describe('embedDocuments', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockPassageEmbed.mockImplementation(fakePassageEmbed)
  })

  it('returns an array with the same length as input texts', async () => {
    const texts = ['hello', 'world', 'foo']
    const result = await embedDocuments(texts)
    expect(result).toHaveLength(3)
  })

  it('converts Float32Array to plain JS number arrays', async () => {
    const result = await embedDocuments(['test'])
    expect(Array.isArray(result[0])).toBe(true)
    // Float32 has lower precision than Float64 — compare with tolerance
    expect(result[0]![0]).toBeCloseTo(0.1, 5)
    expect(result[0]![1]).toBeCloseTo(0.2, 5)
    expect(result[0]![2]).toBeCloseTo(0.3, 5)
  })

  it('handles batches spanning multiple generator yields', async () => {
    mockPassageEmbed.mockImplementation((texts: string[]) =>
      (async function* () {
        const half = Math.ceil(texts.length / 2)
        yield texts.slice(0, half).map(() => new Float32Array([1, 2, 3]))
        yield texts.slice(half).map(() => new Float32Array([4, 5, 6]))
      })()
    )

    const result = await embedDocuments(['a', 'b', 'c', 'd'])
    expect(result).toHaveLength(4)
    expect(result[0]).toEqual([1, 2, 3])
    expect(result[2]).toEqual([4, 5, 6])
  })
})

describe('embedQuery', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockQueryEmbed.mockResolvedValue(new Float32Array([0.5, 0.6, 0.7]))
  })

  it('returns a plain number array', async () => {
    const result = await embedQuery('what is AI?')
    expect(Array.isArray(result)).toBe(true)
    expect(result).toHaveLength(3)
    // Float32 precision: compare with tolerance
    expect(result[0]).toBeCloseTo(0.5, 5)
    expect(result[1]).toBeCloseTo(0.6, 5)
    expect(result[2]).toBeCloseTo(0.7, 5)
  })

  it('calls queryEmbed with the given text', async () => {
    await embedQuery('my query')
    expect(mockQueryEmbed).toHaveBeenCalledWith('my query')
  })
})
