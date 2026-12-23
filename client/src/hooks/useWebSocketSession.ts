import { useEffect, useRef, useState } from 'react'
import type { ClientMessage } from '@shared/protocol'
import type { ConnectionStatus, MatchMessage } from '../types/app'
import { decodeImageFrame } from '../utils/imageCodec'
import { isServerMessage } from '../utils/protocol'

const webSocketUrl = import.meta.env.VITE_WS_URL ||
  (import.meta.env.DEV ? 'ws://localhost:3000/ws' : '')

export const connectionLabel: Record<ConnectionStatus, string> = {
  connecting: 'サーバーへ接続中',
  connected: 'サーバー接続中',
  reconnecting: '再接続しています',
  unavailable: '接続先が未設定',
}

const errorLabel: Record<string, string> = {
  invalid_message: '通信内容を確認できませんでした。再度お試しください。',
  invalid_request: '依頼文を確認してください。',
  invalid_state: '待機状態が更新されました。画面を確認してください。',
  payload_too_large: '送信データが上限を超えています。',
  server_error: 'サーバーで問題が発生しました。',
}

export const useWebSocketSession = () => {
  const [connectionStatus, setConnectionStatus] = useState<ConnectionStatus>(
    webSocketUrl ? 'connecting' : 'unavailable',
  )
  const [isQueued, setIsQueued] = useState(false)
  const [match, setMatch] = useState<MatchMessage | null>(null)
  const [notice, setNotice] = useState(
    webSocketUrl ? '' : '本番の接続先が設定されていません。',
  )
  const [nextBatchAt, setNextBatchAt] = useState<number | null>(null)
  const [serverTimeOffset, setServerTimeOffset] = useState(0)
  const [deliveredImage, setDeliveredImage] = useState<Uint8Array | null>(null)
  const [deliveryErrorVersion, setDeliveryErrorVersion] = useState(0)
  const webSocketRef = useRef<WebSocket | null>(null)

  useEffect(() => {
    if (!webSocketUrl) {
      return
    }

    let disposed = false
    let reconnectDelay = 1000
    let reconnectTimer: number | undefined

    const scheduleReconnect = () => {
      if (disposed) {
        return
      }
      setConnectionStatus('reconnecting')
      reconnectTimer = window.setTimeout(connect, reconnectDelay)
      reconnectDelay = Math.min(reconnectDelay * 2, 15_000)
    }

    const connect = () => {
      if (disposed) {
        return
      }

      let webSocket: WebSocket
      try {
        webSocket = new WebSocket(webSocketUrl)
      } catch {
        scheduleReconnect()
        return
      }

      webSocketRef.current = webSocket
      webSocket.binaryType = 'arraybuffer'
      webSocket.onopen = () => {
        if (disposed) {
          webSocket.close()
          return
        }
        reconnectDelay = 1000
        setConnectionStatus('connected')
        setNotice('')
      }

      webSocket.onmessage = async (event) => {
        if (typeof event.data !== 'string') {
          try {
            const frame = event.data instanceof ArrayBuffer
              ? new Uint8Array(event.data)
              : new Uint8Array(await event.data.arrayBuffer())
            setDeliveredImage(decodeImageFrame(frame))
          } catch {
            setNotice('納品画像を読み取れませんでした。')
          }
          return
        }

        let payload: unknown
        try {
          payload = JSON.parse(event.data)
        } catch {
          setNotice('サーバーからの応答を読み取れませんでした。')
          return
        }
        if (!isServerMessage(payload)) {
          setNotice('サーバーからの応答形式が正しくありません。')
          return
        }

        switch (payload.type) {
          case 'tick_sync':
            setServerTimeOffset(payload.serverTime - Date.now())
            setNextBatchAt(Date.now() + payload.nextBatchInMs)
            break
          case 'matched':
            setIsQueued(false)
            setMatch(payload)
            setDeliveredImage(null)
            setNotice('')
            break
          case 'match_timeout':
            setMatch(null)
            setIsQueued(false)
            setNotice('制限時間になりました。もう一度参加できます。')
            break
          case 'peer_disconnected':
            setMatch(null)
            setIsQueued(false)
            setNotice('相手との接続が終了しました。もう一度参加できます。')
            break
          case 'delivered':
            setMatch(null)
            setIsQueued(false)
            setNotice('納品が完了しました。')
            break
          case 'error':
            if (payload.code === 'invalid_state') {
              setIsQueued(false)
              setMatch(null)
            }
            setDeliveryErrorVersion((version) => version + 1)
            setNotice(errorLabel[payload.code] ?? '通信中に問題が発生しました。')
            break
        }
      }

      webSocket.onclose = () => {
        if (disposed) {
          return
        }
        if (webSocketRef.current === webSocket) {
          webSocketRef.current = null
        }
        setConnectionStatus('reconnecting')
        setIsQueued(false)
        setMatch(null)
        setDeliveredImage(null)
        setNextBatchAt(null)
        setNotice('接続が切れました。待機や進行中の依頼は解除され、再接続後に参加し直せます。')
        scheduleReconnect()
      }
    }

    connect()
    return () => {
      disposed = true
      if (reconnectTimer !== undefined) {
        window.clearTimeout(reconnectTimer)
      }
      webSocketRef.current?.close(1000, 'Client navigation')
      webSocketRef.current = null
    }
  }, [])

  useEffect(() => {
    if (connectionStatus !== 'connected') {
      return
    }
    const heartbeatTimer = window.setInterval(() => {
      const webSocket = webSocketRef.current
      if (webSocket?.readyState === WebSocket.OPEN) {
        webSocket.send(JSON.stringify({ type: 'ping' } satisfies ClientMessage))
      }
    }, 20_000)
    return () => window.clearInterval(heartbeatTimer)
  }, [connectionStatus])

  const sendClientMessage = (message: ClientMessage) => {
    const webSocket = webSocketRef.current
    if (webSocket?.readyState !== WebSocket.OPEN) {
      setNotice('サーバーに接続してから操作してください。')
      return false
    }
    webSocket.send(JSON.stringify(message))
    return true
  }

  const sendBinaryFrame = (frame: Uint8Array) => {
    const webSocket = webSocketRef.current
    if (webSocket?.readyState !== WebSocket.OPEN) {
      setNotice('サーバーに接続してから納品してください。')
      return false
    }
    const binaryFrame = new ArrayBuffer(frame.byteLength)
    new Uint8Array(binaryFrame).set(frame)
    webSocket.send(binaryFrame)
    return true
  }

  return {
    connectionStatus,
    isQueued,
    match,
    notice,
    deliveredImage,
    nextBatchAt,
    serverTimeOffset,
    deliveryErrorVersion,
    setIsQueued,
    setNotice,
    sendClientMessage,
    sendBinaryFrame,
    clearDeliveredImage: () => setDeliveredImage(null),
  }
}
