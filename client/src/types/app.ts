import type { ServerMessage } from '@shared/protocol'

export type Role = 'requester' | 'painter'
export type ConnectionStatus = 'connecting' | 'connected' | 'reconnecting' | 'unavailable'
export type MatchMessage = Extract<ServerMessage, { type: 'matched' }>
