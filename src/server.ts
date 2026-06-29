import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { registerIndexDocumentsTool } from './tools/index-documents.js'
import { registerSearchTool } from './tools/search.js'
import { registerListDocumentsTool } from './tools/list-documents.js'

export function createMcpServer(): McpServer {
  const server = new McpServer({
    name: 'rag-mcp-server',
    version: '1.0.0',
  })

  registerIndexDocumentsTool(server)
  registerSearchTool(server)
  registerListDocumentsTool(server)

  return server
}
