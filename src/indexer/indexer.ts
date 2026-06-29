import { readdir } from 'fs/promises'
import { join, basename, extname } from 'path'
import { extractPdfText } from './pdf.js'
import { chunkText } from './chunker.js'
import { embedDocuments } from '../embeddings/embedder.js'
import { upsertChunks, deleteBySource } from '../qdrant/store.js'
import { config } from '../config.js'

export interface IndexResult {
  indexed: string[]
  errors: Array<{ file: string; error: string }>
  totalChunks: number
}

/** Called at each stage: progress and total are 0-100 integer percentages. */
export type ProgressCallback = (progress: number, total: 100) => Promise<void>

export async function indexDirectory(dirPath: string): Promise<IndexResult> {
  let entries: string[]
  try {
    entries = await readdir(dirPath)
  } catch {
    throw new Error(`Cannot read directory: ${dirPath}`)
  }

  const pdfs = entries.filter((e) => extname(e).toLowerCase() === '.pdf')

  const result: IndexResult = { indexed: [], errors: [], totalChunks: 0 }

  for (const pdf of pdfs) {
    try {
      const count = await indexFile(join(dirPath, pdf))
      result.indexed.push(pdf)
      result.totalChunks += count
    } catch (err) {
      result.errors.push({ file: pdf, error: String(err) })
    }
  }

  return result
}

export async function indexFile(
  filePath: string,
  onProgress?: ProgressCallback,
): Promise<number> {
  const report = onProgress ?? (() => Promise.resolve())
  const source = basename(filePath)

  await report(0, 100)
  await deleteBySource(source)

  await report(10, 100)
  const { text } = await extractPdfText(filePath)

  await report(30, 100)
  const chunks = chunkText(text, config.indexing.chunkSize, config.indexing.chunkOverlap)

  if (chunks.length === 0) return 0

  await report(50, 100)
  const vectors = await embedDocuments(chunks.map((c) => c.text))

  await report(90, 100)
  await upsertChunks(
    chunks.map((chunk, i) => ({
      vector: vectors[i] ?? [],
      text: chunk.text,
      source,
      chunkIndex: chunk.index,
      totalChunks: chunks.length,
    })),
  )

  await report(100, 100)
  return chunks.length
}
