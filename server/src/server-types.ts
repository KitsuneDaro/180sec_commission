import type { Duplex } from 'node:stream'

export type LogLevel = 'info' | 'warn' | 'error'
export type ServerLogger = (level: LogLevel, event: string) => void

export type ApplicationServerOptions = {
  allowedOrigins?: readonly string[]
  heartbeatIntervalMs?: number
  batchIntervalMs?: number
  matchDurationMs?: number
  now?: () => number
  logger?: ServerLogger
}

export type ApplicationServer = {
  httpServer: import('node:http').Server
  close: () => Promise<void>
}

export type AliveWebSocket = import('ws').WebSocket & { isAlive: boolean }

export const rejectUpgrade = (
  socket: Duplex,
  statusCode: 400 | 403 | 404,
) => {
  const statusText = {
    400: 'Bad Request',
    403: 'Forbidden',
    404: 'Not Found',
  }[statusCode]
  socket.end(`HTTP/1.1 ${statusCode} ${statusText}\r\nConnection: close\r\n\r\n`)
}
