/**
 * Test server helper — mirrors the HTTP setup in src/index.ts but
 * accepts a custom port and exposes a close() method for clean teardown.
 */
import { randomUUID } from 'crypto'
import { Hono } from 'hono'
import { cors } from 'hono/cors'
import type { Server } from 'http'
import { serve } from '@hono/node-server'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { isInitializeRequest } from '@modelcontextprotocol/sdk/types.js'
import { toFetchResponse, toReqRes } from 'fetch-to-node'
import { createMcpServer } from '../../../server.js'

export interface TestServer {
  url: string
  close: () => Promise<void>
}

export async function startTestServer(port: number): Promise<TestServer> {
  const app = new Hono()
  const sessions = new Map<string, StreamableHTTPServerTransport>()

  app.use('*', cors({ origin: '*', allowMethods: ['GET', 'POST', 'DELETE', 'OPTIONS'] }))

  app.get('/health', (c) => c.json({ status: 'ok' }))

  // POST — session init + client messages
  app.post('/mcp', async (c) => {
    const sessionId = c.req.header('mcp-session-id')
    const { req, res } = toReqRes(c.req.raw)
    let body: unknown

    try {
      body = await c.req.json()
    } catch {
      return c.json({ error: 'Invalid JSON' }, 400)
    }

    if (sessionId && sessions.has(sessionId)) {
      await sessions.get(sessionId)!.handleRequest(req, res, body)
      return toFetchResponse(res)
    }

    if (sessionId && !sessions.has(sessionId)) {
      return c.json({ error: 'Session not found' }, 404)
    }

    if (!isInitializeRequest(body)) {
      return c.json({ error: 'Must be an initialize request' }, 400)
    }

    const id = randomUUID()
    let transport: StreamableHTTPServerTransport
    transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: () => id,
      onsessioninitialized: (sid) => { sessions.set(sid, transport) },
    })
    transport.onclose = () => sessions.delete(id)

    const server = createMcpServer()
    await server.connect(transport)

    await transport.handleRequest(req, res, body)
    return toFetchResponse(res)
  })

  // GET — SSE stream
  app.get('/mcp', async (c) => {
    const sessionId = c.req.header('mcp-session-id')
    if (!sessionId || !sessions.has(sessionId)) {
      return c.json({ error: 'Session not found' }, 404)
    }
    const { req, res } = toReqRes(c.req.raw)
    await sessions.get(sessionId)!.handleRequest(req, res)
    return toFetchResponse(res)
  })

  // DELETE — close session
  app.delete('/mcp', async (c) => {
    const sessionId = c.req.header('mcp-session-id')
    if (sessionId) {
      const t = sessions.get(sessionId)
      if (t) {
        await t.close()
        sessions.delete(sessionId)
      }
    }
    return new Response(null, { status: 204 })
  })

  return new Promise((resolve, reject) => {
    let httpServer: Server

    try {
      httpServer = serve({ fetch: app.fetch, port }, () => {
        const url = `http://localhost:${port}`
        resolve({
          url,
          close: () =>
            new Promise<void>((res, rej) => {
              for (const t of sessions.values()) t.close().catch(() => {})
              httpServer.close((err) => (err ? rej(err) : res()))
            }),
        })
      }) as Server
    } catch (err) {
      reject(err)
    }
  })
}
