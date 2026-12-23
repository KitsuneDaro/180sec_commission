import { useEffect, useRef, useState } from 'react'
import type { ClientMessage, RtcSignal, ServerMessage } from '@shared/protocol'
import type { ConnectionStatus, MatchMessage } from '../types/app'
import { decodeImageFrame } from '../utils/imageCodec'
import { isServerMessage } from '../utils/protocol'
import {
  DISCONNECTED_GRACE_PERIOD_MS,
  errorLabel,
  PEER_CONNECTION_TIMEOUT_MS,
  toArrayBuffer,
} from '../utils/sessionTransport'

const webSocketUrl = import.meta.env.VITE_WS_URL ||
  (import.meta.env.DEV ? 'ws://localhost:3000/ws' : '')
const stunUrls = (import.meta.env.VITE_STUN_URL ?? '')
  .split(',')
  .map((url: string) => url.trim())
  .filter(Boolean)
export { connectionLabel } from '../utils/sessionTransport'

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
  const [lastDeliveredImage, setLastDeliveredImage] = useState<Uint8Array | null>(null)
  const [deliveryErrorVersion, setDeliveryErrorVersion] = useState(0)
  const webSocketRef = useRef<WebSocket | null>(null)
  const activeMatchRef = useRef<MatchMessage | null>(null)
  const peerConnectionRef = useRef<RTCPeerConnection | null>(null)
  const dataChannelRef = useRef<RTCDataChannel | null>(null)
  const relayFallbackMatchIdRef = useRef<string | null>(null)
  const relayFallbackRequestedMatchIdRef = useRef<string | null>(null)
  const p2pDeliveryStartedMatchIdRef = useRef<string | null>(null)
  const p2pDeliveryStartRequestedMatchIdRef = useRef<string | null>(null)
  const pendingDeliveryFrameRef = useRef<Uint8Array | null>(null)
  const activeDeliveryFrameRef = useRef<Uint8Array | null>(null)
  const pendingIceCandidatesRef = useRef<RTCIceCandidateInit[]>([])
  const signalQueueRef = useRef(Promise.resolve())
  const peerConnectionTimerRef = useRef<number | undefined>(undefined)
  const disconnectedTimerRef = useRef<number | undefined>(undefined)

  const sendControlMessage = (message: ClientMessage): boolean => {
    const webSocket = webSocketRef.current
    if (webSocket?.readyState !== WebSocket.OPEN) {
      return false
    }
    webSocket.send(JSON.stringify(message))
    return true
  }

  const sendBinaryOverWebSocket = (frame: Uint8Array): boolean => {
    const webSocket = webSocketRef.current
    if (webSocket?.readyState !== WebSocket.OPEN) {
      return false
    }
    webSocket.send(toArrayBuffer(frame))
    return true
  }

  const clearPeerConnectionTimers = () => {
    if (peerConnectionTimerRef.current !== undefined) {
      window.clearTimeout(peerConnectionTimerRef.current)
      peerConnectionTimerRef.current = undefined
    }
    if (disconnectedTimerRef.current !== undefined) {
      window.clearTimeout(disconnectedTimerRef.current)
      disconnectedTimerRef.current = undefined
    }
  }

  const closePeerConnection = () => {
    clearPeerConnectionTimers()
    const dataChannel = dataChannelRef.current
    dataChannelRef.current = null
    if (dataChannel) {
      dataChannel.onopen = null
      dataChannel.onmessage = null
      dataChannel.onerror = null
      dataChannel.onclose = null
      if (dataChannel.readyState !== 'closed') {
        dataChannel.close()
      }
    }

    const peerConnection = peerConnectionRef.current
    peerConnectionRef.current = null
    if (peerConnection) {
      peerConnection.onicecandidate = null
      peerConnection.ondatachannel = null
      peerConnection.onconnectionstatechange = null
      peerConnection.oniceconnectionstatechange = null
      peerConnection.close()
    }
    pendingIceCandidatesRef.current = []
  }

  const sendPendingRelayFrame = () => {
    const frame = pendingDeliveryFrameRef.current
    if (!frame) {
      return
    }
    if (!sendBinaryOverWebSocket(frame)) {
      pendingDeliveryFrameRef.current = null
      setDeliveryErrorVersion((version) => version + 1)
      setNotice('サーバーへ接続できず、画像を送信できませんでした。')
      return
    }
    pendingDeliveryFrameRef.current = null
    setNotice('サーバー経由で画像を送信しています。')
  }

  const requestRelayFallback = (matchId: string) => {
    if (
      relayFallbackMatchIdRef.current === matchId ||
      relayFallbackRequestedMatchIdRef.current === matchId ||
      p2pDeliveryStartedMatchIdRef.current === matchId
    ) {
      return
    }
    if (sendControlMessage({ type: 'request_relay', matchId })) {
      relayFallbackRequestedMatchIdRef.current = matchId
      setNotice('P2P接続を確立できないため、サーバー中継へ切り替えています。')
    }
  }

  const requestP2PDeliveryStart = () => {
    const currentMatch = activeMatchRef.current
    const dataChannel = dataChannelRef.current
    if (
      currentMatch?.role !== 'painter' ||
      !pendingDeliveryFrameRef.current ||
      dataChannel?.readyState !== 'open' ||
      relayFallbackMatchIdRef.current === currentMatch.matchId ||
      p2pDeliveryStartRequestedMatchIdRef.current === currentMatch.matchId ||
      p2pDeliveryStartedMatchIdRef.current === currentMatch.matchId
    ) {
      return
    }

    if (sendControlMessage({
      type: 'begin_p2p_delivery',
      matchId: currentMatch.matchId,
    })) {
      p2pDeliveryStartRequestedMatchIdRef.current = currentMatch.matchId
      setNotice('P2Pで画像を送信する準備をしています。')
    }
  }

  const receivePeerImage = (matchId: string, data: unknown) => {
    if (!(data instanceof ArrayBuffer)) {
      setNotice('P2Pから受信した画像の形式が正しくありません。')
      return
    }
    try {
      const image = decodeImageFrame(new Uint8Array(data))
      setDeliveredImage(image)
      setLastDeliveredImage(image)
      if (!sendControlMessage({ type: 'p2p_delivery_received', matchId })) {
        setNotice('画像は受信しましたが、納品確認をサーバーへ送信できませんでした。')
      }
    } catch {
      setNotice('納品画像を読み取れませんでした。')
    }
  }

  const attachDataChannel = (matchMessage: MatchMessage, dataChannel: RTCDataChannel) => {
    dataChannel.binaryType = 'arraybuffer'
    dataChannelRef.current = dataChannel
    dataChannel.onopen = () => {
      if (activeMatchRef.current?.matchId !== matchMessage.matchId) {
        dataChannel.close()
        return
      }
      if (peerConnectionTimerRef.current !== undefined) {
        window.clearTimeout(peerConnectionTimerRef.current)
        peerConnectionTimerRef.current = undefined
      }
      setNotice('P2P接続が確立しました。画像は直接送信されます。')
      requestP2PDeliveryStart()
    }
    dataChannel.onmessage = (event) => {
      if (
        activeMatchRef.current?.matchId === matchMessage.matchId &&
        matchMessage.role === 'requester'
      ) {
        receivePeerImage(matchMessage.matchId, event.data)
      }
    }
    dataChannel.onerror = () => {
      if (p2pDeliveryStartedMatchIdRef.current !== matchMessage.matchId) {
        requestRelayFallback(matchMessage.matchId)
      }
    }
    dataChannel.onclose = () => {
      if (
        activeMatchRef.current?.matchId === matchMessage.matchId &&
        relayFallbackMatchIdRef.current !== matchMessage.matchId &&
        p2pDeliveryStartedMatchIdRef.current !== matchMessage.matchId
      ) {
        requestRelayFallback(matchMessage.matchId)
      }
    }
    if (dataChannel.readyState === 'open') {
      dataChannel.onopen?.(new Event('open'))
    }
  }

  const startPeerConnection = (matchMessage: MatchMessage) => {
    closePeerConnection()
    activeMatchRef.current = matchMessage
    relayFallbackMatchIdRef.current = null
    relayFallbackRequestedMatchIdRef.current = null
    p2pDeliveryStartedMatchIdRef.current = null
    p2pDeliveryStartRequestedMatchIdRef.current = null
    pendingDeliveryFrameRef.current = null
    activeDeliveryFrameRef.current = null
    signalQueueRef.current = Promise.resolve()
    setNotice('P2P接続を開始しています。')

    if (typeof RTCPeerConnection !== 'function') {
      requestRelayFallback(matchMessage.matchId)
      return
    }

    let peerConnection: RTCPeerConnection
    try {
      peerConnection = new RTCPeerConnection({
        iceServers: stunUrls.length > 0 ? [{ urls: stunUrls }] : [],
      })
    } catch {
      requestRelayFallback(matchMessage.matchId)
      return
    }
    peerConnectionRef.current = peerConnection

    peerConnection.onicecandidate = (event) => {
      if (
        !event.candidate ||
        activeMatchRef.current?.matchId !== matchMessage.matchId ||
        relayFallbackMatchIdRef.current === matchMessage.matchId
      ) {
        return
      }
      const candidate = event.candidate.toJSON()
      if (!candidate.candidate) {
        return
      }
      const signal: RtcSignal = {
        type: 'ice_candidate',
        candidate: candidate.candidate,
        sdpMid: candidate.sdpMid ?? null,
        sdpMLineIndex: candidate.sdpMLineIndex ?? null,
        ...(candidate.usernameFragment !== undefined
          ? { usernameFragment: candidate.usernameFragment }
          : {}),
      }
      sendControlMessage({ type: 'rtc_signal', matchId: matchMessage.matchId, signal })
    }

    peerConnection.onconnectionstatechange = () => {
      if (activeMatchRef.current?.matchId !== matchMessage.matchId) {
        return
      }
      if (peerConnection.connectionState === 'failed') {
        requestRelayFallback(matchMessage.matchId)
        return
      }
      if (peerConnection.connectionState === 'disconnected') {
        disconnectedTimerRef.current = window.setTimeout(() => {
          if (peerConnection.connectionState === 'disconnected') {
            requestRelayFallback(matchMessage.matchId)
          }
        }, DISCONNECTED_GRACE_PERIOD_MS)
      } else if (disconnectedTimerRef.current !== undefined) {
        window.clearTimeout(disconnectedTimerRef.current)
        disconnectedTimerRef.current = undefined
      }
    }
    peerConnection.oniceconnectionstatechange = () => {
      if (peerConnection.iceConnectionState === 'failed') {
        requestRelayFallback(matchMessage.matchId)
      }
    }

    if (matchMessage.role === 'painter') {
      attachDataChannel(matchMessage, peerConnection.createDataChannel('image', {
        ordered: true,
      }))
    } else {
      peerConnection.ondatachannel = (event) => attachDataChannel(matchMessage, event.channel)
    }

    peerConnectionTimerRef.current = window.setTimeout(
      () => requestRelayFallback(matchMessage.matchId),
      PEER_CONNECTION_TIMEOUT_MS,
    )

    if (matchMessage.role === 'painter') {
      void peerConnection.createOffer()
        .then((offer) => peerConnection.setLocalDescription(offer))
        .then(() => {
          const sdp = peerConnection.localDescription?.sdp
          if (!sdp || activeMatchRef.current?.matchId !== matchMessage.matchId) {
            return
          }
          sendControlMessage({
            type: 'rtc_signal',
            matchId: matchMessage.matchId,
            signal: { type: 'offer', sdp },
          })
        })
        .catch(() => requestRelayFallback(matchMessage.matchId))
    }
  }

  const processRtcSignalMessage = async (
    message: Extract<ServerMessage, { type: 'rtc_signal' }>,
  ) => {
    const currentMatch = activeMatchRef.current
    const peerConnection = peerConnectionRef.current
    if (
      !currentMatch ||
      currentMatch.matchId !== message.matchId ||
      !peerConnection ||
      relayFallbackMatchIdRef.current === message.matchId
    ) {
      return
    }
    const expectedSender = currentMatch.role === 'requester' ? 'painter' : 'requester'
    if (message.from !== expectedSender) {
      return
    }

    const addPendingIceCandidates = async () => {
      const candidates = pendingIceCandidatesRef.current.splice(0)
      for (const candidate of candidates) {
        await peerConnection.addIceCandidate(candidate)
      }
    }

    const signal = message.signal
    if (signal.type === 'ice_candidate') {
      const candidate: RTCIceCandidateInit = {
        candidate: signal.candidate,
        sdpMid: signal.sdpMid,
        sdpMLineIndex: signal.sdpMLineIndex,
        ...(signal.usernameFragment !== undefined
          ? { usernameFragment: signal.usernameFragment }
          : {}),
      }
      if (!peerConnection.remoteDescription) {
        pendingIceCandidatesRef.current.push(candidate)
      } else {
        await peerConnection.addIceCandidate(candidate)
      }
      return
    }

    if (signal.type === 'offer' && currentMatch.role === 'requester') {
      await peerConnection.setRemoteDescription({ type: 'offer', sdp: signal.sdp })
      await addPendingIceCandidates()
      const answer = await peerConnection.createAnswer()
      await peerConnection.setLocalDescription(answer)
      const sdp = peerConnection.localDescription?.sdp
      if (sdp) {
        sendControlMessage({
          type: 'rtc_signal',
          matchId: message.matchId,
          signal: { type: 'answer', sdp },
        })
      }
      return
    }

    if (signal.type === 'answer' && currentMatch.role === 'painter') {
      await peerConnection.setRemoteDescription({ type: 'answer', sdp: signal.sdp })
      await addPendingIceCandidates()
    }
  }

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
            const image = decodeImageFrame(frame)
            setDeliveredImage(image)
            setLastDeliveredImage(image)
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
            startPeerConnection(payload)
            break
          case 'rtc_signal':
            signalQueueRef.current = signalQueueRef.current
              .then(() => processRtcSignalMessage(payload))
              .catch(() => requestRelayFallback(payload.matchId))
            break
          case 'relay_fallback':
            relayFallbackMatchIdRef.current = payload.matchId
            relayFallbackRequestedMatchIdRef.current = payload.matchId
            closePeerConnection()
            setNotice('P2P接続を確立できないため、サーバー中継に切り替えました。')
            sendPendingRelayFrame()
            break
          case 'p2p_delivery_ready': {
            const currentMatch = activeMatchRef.current
            const dataChannel = dataChannelRef.current
            const frame = pendingDeliveryFrameRef.current
            if (
              currentMatch?.role !== 'painter' ||
              currentMatch.matchId !== payload.matchId ||
              !frame
            ) {
              break
            }
            if (dataChannel?.readyState !== 'open') {
              sendControlMessage({
                type: 'cancel_p2p_delivery',
                matchId: payload.matchId,
              })
              break
            }
            try {
              dataChannel.send(toArrayBuffer(frame))
              pendingDeliveryFrameRef.current = null
              p2pDeliveryStartedMatchIdRef.current = payload.matchId
              setNotice('P2P経由で画像を送信しています。')
            } catch {
              sendControlMessage({
                type: 'cancel_p2p_delivery',
                matchId: payload.matchId,
              })
              setNotice('P2Pで画像を送信できず、中継へ切り替えています。')
            }
            break
          }
          case 'p2p_delivery_cancelled':
            if (activeMatchRef.current?.matchId === payload.matchId) {
              p2pDeliveryStartedMatchIdRef.current = null
              p2pDeliveryStartRequestedMatchIdRef.current = null
              requestRelayFallback(payload.matchId)
            }
            break
          case 'match_timeout':
            closePeerConnection()
            activeMatchRef.current = null
            pendingDeliveryFrameRef.current = null
            setMatch(null)
            setIsQueued(false)
            setNotice('制限時間になりました。もう一度参加できます。')
            break
          case 'peer_disconnected':
            closePeerConnection()
            activeMatchRef.current = null
            pendingDeliveryFrameRef.current = null
            setMatch(null)
            setIsQueued(false)
            setNotice('相手との接続が終了しました。もう一度参加できます。')
            break
          case 'delivered':
            if (
              activeMatchRef.current?.role === 'painter' &&
              activeDeliveryFrameRef.current
            ) {
              const image = decodeImageFrame(activeDeliveryFrameRef.current)
              setLastDeliveredImage(image)
              setDeliveredImage(image)
            }
            closePeerConnection()
            activeMatchRef.current = null
            pendingDeliveryFrameRef.current = null
            activeDeliveryFrameRef.current = null
            setMatch(null)
            setIsQueued(false)
            setNotice('納品が完了しました。')
            break
          case 'error':
            if (payload.code === 'invalid_state') {
              setIsQueued(false)
              if (!activeMatchRef.current) {
                setMatch(null)
              }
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
        closePeerConnection()
        activeMatchRef.current = null
        pendingDeliveryFrameRef.current = null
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
      closePeerConnection()
      activeMatchRef.current = null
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
    if (!sendControlMessage(message)) {
      setNotice('サーバーに接続してから操作してください。')
      return false
    }
    return true
  }

  const sendBinaryFrame = (frame: Uint8Array) => {
    const currentMatch = activeMatchRef.current
    if (currentMatch?.role !== 'painter') {
      setNotice('納品できる依頼がありません。')
      return false
    }

    pendingDeliveryFrameRef.current = frame.slice()
    activeDeliveryFrameRef.current = frame.slice()
    if (relayFallbackMatchIdRef.current === currentMatch.matchId) {
      sendPendingRelayFrame()
      return pendingDeliveryFrameRef.current === null
    }

    if (dataChannelRef.current?.readyState === 'open') {
      requestP2PDeliveryStart()
    } else {
      setNotice('P2P接続を確認しています。接続できない場合はサーバー中継に切り替えます。')
    }
    return true
  }

  return {
    connectionStatus,
    isQueued,
    match,
    notice,
    deliveredImage,
    lastDeliveredImage,
    nextBatchAt,
    serverTimeOffset,
    deliveryErrorVersion,
    setIsQueued,
    setNotice,
    sendClientMessage,
    sendBinaryFrame,
    clearDeliveredImage: () => setDeliveredImage(null),
    clearDeliveryImages: () => {
      setDeliveredImage(null)
      setLastDeliveredImage(null)
    },
  }
}
