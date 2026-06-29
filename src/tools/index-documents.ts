import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { resolve, basename } from 'path'
import { existsSync } from 'fs'
import { indexFile } from '../indexer/indexer.js'
import type { ProgressCallback } from '../indexer/indexer.js'

export function registerIndexDocumentsTool(server: McpServer): void {
  server.registerTool(
    'index_document',
    {
      description:
        'Upload and index a single PDF document for semantic search. ' +
        'Provide the absolute or relative path to the PDF file. ' +
        'Re-indexing the same file replaces its previous vectors automatically.',
      inputSchema: z.object({
        path: z.string().describe('Absolute or relative path to the PDF file to index'),
      }),
    },
    async ({ path }, extra) => {
      const filePath = resolve(path)

      if (!existsSync(filePath)) {
        return {
          isError: true,
          content: [{ type: 'text', text: `File not found: ${filePath}` }],
        }
      }

      if (!filePath.toLowerCase().endsWith('.pdf')) {
        return {
          isError: true,
          content: [{ type: 'text', text: `Not a PDF file: ${filePath}` }],
        }
      }

      const progressToken = (extra._meta as Record<string, unknown> | undefined)?.progressToken

      const onProgress: ProgressCallback = async (progress, total) => {
        if (progressToken !== undefined) {
          await server.server.notification({
            method: 'notifications/progress',
            params: { progressToken, progress, total },
          })
        }
      }

      const startTime = Date.now()
      const chunks = await indexFile(filePath, onProgress)
      const elapsed = ((Date.now() - startTime) / 1000).toFixed(1)
      const fileName = basename(filePath)

      const lines = [
        '╔══════════════════════════════════════╗',
        '║       Document indexed successfully       ║',
        '╚══════════════════════════════════════╝',
        '',
        `  File    : ${fileName}`,
        `  Chunks  : ${chunks}`,
        `  Vectors : ${chunks} × 384 dims`,
        `  Time    : ${elapsed}s`,
        '',
        'Ready for semantic search.',
      ]

      return { content: [{ type: 'text', text: lines.join('\n') }] }
    },
  )
}
