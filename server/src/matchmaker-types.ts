import type { RtcSignal, ServerMessage } from '../../shared/src/protocol.js'

export type MatchPeer = {
  isOpen: () => boolean
  send: (message: ServerMessage) => void
  sendBinary: (frame: Uint8Array, callback: (error?: Error) => void) => void
}

export type PendingRequester = {
  peer: MatchPeer
  text: string
}

export type ActiveMatch = {
  matchId: string
  requester: MatchPeer
  painter: MatchPeer
  timeout: ReturnType<typeof setTimeout>
  deliveryPending: boolean
  relayFallback: boolean
  p2pDeliveryStarted: boolean
}

export type MatchmakerOptions = {
  now?: () => number
  batchIntervalMs?: number
  matchDurationMs?: number
  random?: () => number
  createMatchId?: () => string
  logger?: (event: string) => void
}

export type { RtcSignal }
