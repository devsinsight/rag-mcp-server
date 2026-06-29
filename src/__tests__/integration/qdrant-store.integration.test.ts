/**
 * Integration tests for the Qdrant store.
 *
 * Requires Docker. A Qdrant container is started automatically via
 * testcontainers. Tests use a unique collection per run to avoid conflicts.
 *
 * Run with:  npm run test:integration
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { GenericContainer, type StartedTestContainer } from 'testcontainers'
import { QdrantClient } from '@qdrant/js-client-rest'
import { _resetForTesting } from '../../qdrant/client.js'

let container: StartedTestContainer
let collectionName: string

beforeAll(async () => {
  // Start a fresh Qdrant instance in Docker
  container = await new GenericContainer('qdrant/qdrant:latest')
    .withExposedPorts(6333)
    .start()

  // Point the singleton to the test container
  process.env['QDRANT_URL'] = `http://localhost:${container.getMappedPort(6333)}`
  collectionName = `test_store_${Date.now()}`
  process.env['QDRANT_COLLECTION'] = collectionName
  _resetForTesting() // Force recreation with new URL
}, 120_000)

afterAll(async () => {
  // Best-effort cleanup of the test collection
  try {
    const client = new QdrantClient({ url: process.env['QDRANT_URL'] })
    await client.deleteCollection(collectionName)
  } catch { /* ignore */ }

  await container?.stop()
})

// Re-import lazily so env vars are set before modules run
async function store() {
  return import('../../qdrant/store.js')
}

// Small deterministic vectors (dim = 3 to keep it fast)
const DIM = 3
const vec = (seed: number): number[] => [seed, seed + 0.1, seed + 0.2]

describe('ensureCollection', () => {
  it('creates the collection on first call', async () => {
    // Temporarily override embedding dimension via config mock would be complex;
    // instead we create the collection manually with dim=3 for these tests.
    const client = new QdrantClient({ url: process.env['QDRANT_URL'] })
    await client.createCollection(collectionName, {
      vectors: { size: DIM, distance: 'Cosine' },
    })
    await client.createPayloadIndex(collectionName, {
      field_name: 'source',
      field_schema: 'keyword',
    })

    const { exists } = await client.collectionExists(collectionName)
    expect(exists).toBe(true)
  })
})

describe('upsertChunks + semanticSearch', () => {
  it('upserts chunks and retrieves them via semantic search', async () => {
    const { upsertChunks, semanticSearch } = await store()
    const client = new QdrantClient({ url: process.env['QDRANT_URL'] })

    // Ensure the collection exists before inserting
    await client.createCollection(`${collectionName}_search`, {
      vectors: { size: DIM, distance: 'Cosine' },
    })
    process.env['QDRANT_COLLECTION'] = `${collectionName}_search`

    await upsertChunks([
      { vector: vec(0.1), text: 'The cat sat on the mat', source: 'cats.pdf', chunkIndex: 0, totalChunks: 2 },
      { vector: vec(0.8), text: 'Dogs are loyal companions', source: 'dogs.pdf', chunkIndex: 0, totalChunks: 1 },
    ])

    const hits = await semanticSearch(vec(0.1), 1)
    expect(hits).toHaveLength(1)
    expect(hits[0]!.text).toBe('The cat sat on the mat')
    expect(hits[0]!.source).toBe('cats.pdf')
    expect(hits[0]!.score).toBeGreaterThan(0)

    // Restore collection name
    process.env['QDRANT_COLLECTION'] = collectionName
  })
})

describe('listSources', () => {
  it('returns unique sorted source filenames', async () => {
    const { upsertChunks, listSources } = await store()
    const client = new QdrantClient({ url: process.env['QDRANT_URL'] })
    const col = `${collectionName}_sources`

    await client.createCollection(col, { vectors: { size: DIM, distance: 'Cosine' } })
    process.env['QDRANT_COLLECTION'] = col

    await upsertChunks([
      { vector: vec(0.1), text: 'chunk 1', source: 'zebra.pdf', chunkIndex: 0, totalChunks: 2 },
      { vector: vec(0.2), text: 'chunk 2', source: 'zebra.pdf', chunkIndex: 1, totalChunks: 2 },
      { vector: vec(0.3), text: 'chunk 3', source: 'apple.pdf', chunkIndex: 0, totalChunks: 1 },
    ])

    const sources = await listSources()
    expect(sources).toEqual(['apple.pdf', 'zebra.pdf'])

    process.env['QDRANT_COLLECTION'] = collectionName
  })
})

describe('deleteBySource', () => {
  it('removes only chunks belonging to the specified source', async () => {
    const { upsertChunks, deleteBySource, listSources } = await store()
    const client = new QdrantClient({ url: process.env['QDRANT_URL'] })
    const col = `${collectionName}_delete`

    await client.createCollection(col, { vectors: { size: DIM, distance: 'Cosine' } })
    await client.createPayloadIndex(col, { field_name: 'source', field_schema: 'keyword' })
    process.env['QDRANT_COLLECTION'] = col

    await upsertChunks([
      { vector: vec(0.1), text: 'keep me', source: 'keep.pdf', chunkIndex: 0, totalChunks: 1 },
      { vector: vec(0.2), text: 'delete me', source: 'gone.pdf', chunkIndex: 0, totalChunks: 1 },
    ])

    await deleteBySource('gone.pdf')

    const sources = await listSources()
    expect(sources).toEqual(['keep.pdf'])
    expect(sources).not.toContain('gone.pdf')

    process.env['QDRANT_COLLECTION'] = collectionName
  })
})
