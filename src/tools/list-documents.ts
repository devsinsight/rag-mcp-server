import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { listSources } from '../qdrant/store.js'

export function registerListDocumentsTool(server: McpServer): void {
  server.registerTool(
    'list_indexed_documents',
    {
      description: 'List all PDF documents that are currently indexed and available for search.',
      inputSchema: z.object({}),
    },
    async () => {
      const sources = await listSources()

      if (sources.length === 0) {
        return {
          content: [
            {
              type: 'text',
              text: 'No documents indexed yet. Use index_documents to index PDF files.',
            },
          ],
        }
      }

      const list = sources.map((s, i) => `${i + 1}. ${s}`).join('\n')
      return {
        content: [{ type: 'text', text: `Indexed documents (${sources.length}):\n\n${list}` }],
      }
    },
  )
}
