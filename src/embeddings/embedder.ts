import { EmbeddingModel, FlagEmbedding } from 'fastembed'
import { config } from '../config.js'

let _model: FlagEmbedding | null = null

async function model(): Promise<FlagEmbedding> {
  if (!_model) {
    _model = await FlagEmbedding.init({
      model: EmbeddingModel.BGESmallENV15,
      cacheDir: config.embedding.cacheDir,
    })
  }
  return _model
}

/**
 * Embed a batch of document passages.
 * Uses passageEmbed which is optimised for longer texts at indexing time.
 */
export async function embedDocuments(texts: string[]): Promise<number[][]> {
  const m = await model()
  const results: number[][] = []

  for await (const batch of m.passageEmbed(texts, 32)) {
    for (const vec of batch) {
      results.push(Array.from(vec))
    }
  }

  return results
}

/**
 * Embed a single search query.
 * Uses queryEmbed which applies query-specific instruction prefixes.
 */
export async function embedQuery(text: string): Promise<number[]> {
  const m = await model()
  const vec = await m.queryEmbed(text)
  return Array.from(vec)
}
