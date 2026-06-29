import { randomUUID } from 'crypto'
import { config } from '../config.js'
import { qdrant } from './client.js'

// Lazy getter so integration tests can override QDRANT_COLLECTION via process.env
const col = (): string => process.env['QDRANT_COLLECTION'] ?? 'rag_documents'

export interface ChunkRecord {
  vector: number[]
  text: string
  source: string
  chunkIndex: number
  totalChunks: number
}

export interface SearchHit {
  score: number
  text: string
  source: string
  chunkIndex: number
}

export async function ensureCollection(): Promise<void> {
  const client = qdrant()
  const { exists } = await client.collectionExists(col())

  if (!exists) {
    await client.createCollection(col(), {
      vectors: {
        size: config.embedding.dimension,
        distance: 'Cosine',
      },
      optimizers_config: { default_segment_number: 2 },
    })

    // Index source field for fast per-document filtering
    await client.createPayloadIndex(col(), {
      field_name: 'source',
      field_schema: 'keyword',
    })
  }
}

export async function upsertChunks(chunks: ChunkRecord[]): Promise<void> {
  if (chunks.length === 0) return

  const client = qdrant()
  const BATCH = 64

  for (let i = 0; i < chunks.length; i += BATCH) {
    const slice = chunks.slice(i, i + BATCH)
    await client.upsert(col(), {
      wait: true,
      points: slice.map((c) => ({
        id: randomUUID(),
        vector: c.vector,
        payload: {
          text: c.text,
          source: c.source,
          chunkIndex: c.chunkIndex,
          totalChunks: c.totalChunks,
        },
      })),
    })
  }
}

export async function semanticSearch(
  queryVector: number[],
  limit: number,
  source?: string,
): Promise<SearchHit[]> {
  const client = qdrant()

  const results = await client.search(col(), {
    vector: queryVector,
    limit,
    with_payload: true,
    ...(source && {
      filter: {
        must: [{ key: 'source', match: { value: source } }],
      },
    }),
  })

  return results.map((r) => ({
    score: r.score,
    text: String(r.payload?.['text'] ?? ''),
    source: String(r.payload?.['source'] ?? ''),
    chunkIndex: Number(r.payload?.['chunkIndex'] ?? 0),
  }))
}

export async function listSources(): Promise<string[]> {
  const client = qdrant()
  const sources = new Set<string>()
  let offset: string | number | null | undefined = undefined

  do {
    const page = await client.scroll(col(), {
      limit: 256,
      with_payload: ['source'],
      offset: offset ?? undefined,
    })

    for (const point of page.points) {
      const src = point.payload?.['source']
      if (typeof src === 'string') sources.add(src)
    }

    const next = page.next_page_offset
    offset = typeof next === 'string' || typeof next === 'number' ? next : null
  } while (offset != null)

  return [...sources].sort()
}

export async function deleteBySource(source: string): Promise<void> {
  const client = qdrant()
  await client.delete(col(), {
    wait: true,
    filter: {
      must: [{ key: 'source', match: { value: source } }],
    },
  })
}
