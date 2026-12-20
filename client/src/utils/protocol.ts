import type { ServerMessage } from '@shared/protocol'

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

export const isServerMessage = (value: unknown): value is ServerMessage => {
  if (!isRecord(value) || typeof value.type !== 'string') {
    return false
  }

  switch (value.type) {
    case 'tick_sync':
      return typeof value.serverTime === 'number' &&
        Number.isFinite(value.serverTime) &&
        typeof value.nextBatchInMs === 'number' &&
        Number.isFinite(value.nextBatchInMs)
    case 'matched':
      return typeof value.matchId === 'string' &&
        typeof value.endsAt === 'number' &&
        Number.isFinite(value.endsAt) &&
        (value.role === 'requester' ||
          (value.role === 'painter' && typeof value.text === 'string'))
    case 'match_timeout':
    case 'peer_disconnected':
    case 'delivered':
      return typeof value.matchId === 'string'
    case 'error':
      return ['invalid_message', 'invalid_request', 'invalid_state', 'payload_too_large', 'server_error']
        .includes(String(value.code))
    default:
      return false
  }
}
