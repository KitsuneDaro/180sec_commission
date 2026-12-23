import type { ConnectionStatus } from '../types/app'

export const PEER_CONNECTION_TIMEOUT_MS = 10_000
export const DISCONNECTED_GRACE_PERIOD_MS = 3_000

export const connectionLabel: Record<ConnectionStatus, string> = {
  connecting: 'サーバーへ接続中',
  connected: 'サーバー接続中',
  reconnecting: '再接続しています',
  unavailable: '接続先が未設定',
}

export const errorLabel: Record<string, string> = {
  invalid_message: '通信内容を確認できませんでした。再度お試しください。',
  invalid_request: '依頼文を確認してください。',
  invalid_state: '待機状態が更新されました。画面を確認してください。',
  payload_too_large: '送信データが上限を超えています。',
  server_error: 'サーバーで問題が発生しました。',
}

export const toArrayBuffer = (bytes: Uint8Array): ArrayBuffer => {
  const buffer = new ArrayBuffer(bytes.byteLength)
  new Uint8Array(buffer).set(bytes)
  return buffer
}
