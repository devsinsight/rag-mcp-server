import 'dotenv/config'
import { resolve } from 'path'

function num(val: string | undefined, fallback: number): number {
  const n = Number(val)
  return Number.isFinite(n) && n > 0 ? n : fallback
}

export const config = {
  port: num(process.env['PORT'], 3000),

  qdrant: {
    url: process.env['QDRANT_URL'] ?? 'http://localhost:6333',
    apiKey: process.env['QDRANT_API_KEY'] || undefined,
    collection: process.env['QDRANT_COLLECTION'] ?? 'rag_documents',
  },

  embedding: {
    // BAAI/bge-small-en-v1.5 — 384 dims, fast, good quality
    dimension: 384,
    cacheDir: resolve('.cache', 'models'),
  },

  indexing: {
    docsDir: resolve(process.env['DOCS_DIR'] ?? '.docs'),
    chunkSize: num(process.env['CHUNK_SIZE'], 512),
    chunkOverlap: num(process.env['CHUNK_OVERLAP'], 64),
  },
} as const
