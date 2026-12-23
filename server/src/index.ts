import { createApplicationServer } from './server.js'

const port = Number(process.env.PORT ?? 3000)
const host = process.env.HOST ?? '0.0.0.0'
const readTestInterval = (name: string): number | undefined => {
  if (process.env.NODE_ENV !== 'test') {
    return undefined
  }

  const interval = Number(process.env[name])
  return Number.isSafeInteger(interval) && interval > 0 ? interval : undefined
}

const { httpServer } = createApplicationServer({
  batchIntervalMs: readTestInterval('MATCH_BATCH_INTERVAL_MS'),
  matchDurationMs: readTestInterval('MATCH_DURATION_MS'),
})

httpServer.listen(port, host, () => {
  console.info(JSON.stringify({ event: 'server_listening', host, port }))
})