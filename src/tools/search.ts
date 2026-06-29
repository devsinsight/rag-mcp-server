import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { embedQuery } from '../embeddings/embedder.js'
import { semanticSearch } from '../qdrant/store.js'

export function registerSearchTool(server: McpServer): void {
  server.registerTool(
    'semantic_search',
    {
      description:
        'Search indexed PDF documents using natural language. ' +
        'Returns the most semantically relevant passages along with their source file and similarity score.',
      inputSchema: z.object({
        query: z.string().min(1).describe('Natural language search query'),
        limit: z
          .number()
          .int()
          .min(1)
          .max(20)
          .optional()
          .describe('Maximum number of results to return (default: 5)'),
        source: z
          .string()
          .optional()
          .describe('Restrict search to a specific document filename, e.g. "report.pdf"'),
      }),
    },
    async ({ query, limit = 5, source }) => {
      const queryVector = await embedQuery(query)
      const hits = await semanticSearch(queryVector, limit, source)

      if (hits.length === 0) {
        return {
          content: [
            {
              type: 'text',
              text: 'No results found. Make sure documents are indexed with index_documents first.',
            },
          ],
        }
      }

      const body = hits
        .map(
          (h, i) =>
            `[${i + 1}] score=${h.score.toFixed(4)}  source="${h.source}"  chunk=${h.chunkIndex}\n${h.text}`,
        )
        .join('\n\n---\n\n')

      return {
        content: [{ type: 'text', text: `Query: "${query}"\n\n${body}` }],
      }
    },
  )
}
