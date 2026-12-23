export const REQUEST_TEXT_MAX_LENGTH = 100
export const MATCH_INTERVAL_MS = 30_000
export const DRAWING_DURATION_MS = 180_000
export const HEARTBEAT_INTERVAL_MS = 30_000
export const CANVAS_WIDTH = 512
export const CANVAS_HEIGHT = 512
export const RAW_IMAGE_BYTES = (CANVAS_WIDTH * CANVAS_HEIGHT) / 8
export const IMAGE_PROTOCOL_VERSION = 0x01
export const IMAGE_HEADER_BYTES = 2
export const MAX_IMAGE_FRAME_BYTES = IMAGE_HEADER_BYTES + RAW_IMAGE_BYTES

export const IMAGE_ENCODING = {
  raw: 0,
  rle: 1,
} as const

export type ImageEncoding = (typeof IMAGE_ENCODING)[keyof typeof IMAGE_ENCODING]

export type ClientMessage =
  | { type: 'join_requester'; text: string }
  | { type: 'update_requester'; text: string }
  | { type: 'join_painter' }
  | { type: 'leave_queue' }
  | { type: 'ping' }
  | { type: 'rtc_signal'; matchId: string; signal: RtcSignal }
  | { type: 'request_relay'; matchId: string }
  | { type: 'begin_p2p_delivery'; matchId: string }
  | { type: 'cancel_p2p_delivery'; matchId: string }
  | { type: 'p2p_delivery_received'; matchId: string }

export type RtcSignal =
  | { type: 'offer' | 'answer'; sdp: string }
  | {
    type: 'ice_candidate'
    candidate: string
    sdpMid: string | null
    sdpMLineIndex: number | null
    usernameFragment?: string | null
  }

type MatchedMessageBase = {
  type: 'matched'
  matchId: string
  endsAt: number
}

export type MatchedMessage =
  | (MatchedMessageBase & { role: 'requester' })
  | (MatchedMessageBase & { role: 'painter'; text: string })

export type ServerErrorCode =
  | 'invalid_message'
  | 'invalid_request'
  | 'invalid_state'
  | 'payload_too_large'
  | 'server_error'

export type ServerMessage =
  | { type: 'tick_sync'; serverTime: number; nextBatchInMs: number }
  | MatchedMessage
  | { type: 'match_timeout'; matchId: string }
  | { type: 'peer_disconnected'; matchId: string }
  | { type: 'delivered'; matchId: string }
  | { type: 'p2p_delivery_ready'; matchId: string }
  | { type: 'p2p_delivery_cancelled'; matchId: string }
  | { type: 'rtc_signal'; matchId: string; from: 'requester' | 'painter'; signal: RtcSignal }
  | { type: 'relay_fallback'; matchId: string }
  | { type: 'error'; code: ServerErrorCode }