import type { ServerMessage } from '@shared/protocol'

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isRtcSignal = (value: unknown) => {
  if (!isRecord(value) || typeof value.type !== 'string') {
    return false
  }
  if (value.type === 'offer' || value.type === 'answer') {
    return typeof value.sdp === 'string'
  }
  return value.type === 'ice_candidate' &&
    typeof value.candidate === 'string' &&
    (typeof value.sdpMid === 'string' || value.sdpMid === null) &&
    (typeof value.sdpMLineIndex === 'number' || value.sdpMLineIndex === null)
}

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
    case 'relay_fallback':
      return typeof value.matchId === 'string'
    case 'p2p_delivery_ready':
    case 'p2p_delivery_cancelled':
      return typeof value.matchId === 'string'
    case 'rtc_signal':
      return typeof value.matchId === 'string' &&
        (value.from === 'requester' || value.from === 'painter') &&
        isRtcSignal(value.signal)
    case 'error':
      return ['invalid_message', 'invalid_request', 'invalid_state', 'payload_too_large', 'server_error']
        .includes(String(value.code))
    default:
      return false
  }
}
