import { QdrantClient } from '@qdrant/js-client-rest'

let _client: QdrantClient | null = null

export function qdrant(): QdrantClient {
  if (!_client) {
    // Read from process.env directly so tests can override before the first call
    const url = process.env['QDRANT_URL'] ?? 'http://localhost:6333'
    const apiKey = process.env['QDRANT_API_KEY'] || undefined
    _client = new QdrantClient({ url, ...(apiKey && { apiKey }) })
  }
  return _client
}

/** Reset the singleton — used in integration tests to pick up a new QDRANT_URL. */
export function _resetForTesting(): void {
  _client = null
}
