import { useEffect, useRef, useState, type FormEvent } from 'react'
import {
  DRAWING_DURATION_MS,
  REQUEST_TEXT_MAX_LENGTH,
  type ClientMessage,
  type ServerMessage,
} from '@shared/protocol'
import './App.css'

type Role = 'requester' | 'painter'
type ConnectionStatus = 'connecting' | 'connected' | 'reconnecting' | 'unavailable'
type MatchMessage = Extract<ServerMessage, { type: 'matched' }>

const webSocketUrl = import.meta.env.VITE_WS_URL ||
  (import.meta.env.DEV ? 'ws://localhost:3000/ws' : '')

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isServerMessage = (value: unknown): value is ServerMessage => {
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

const formatDuration = (milliseconds: number) => {
  const totalSeconds = Math.max(0, Math.ceil(milliseconds / 1000))
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
}

const connectionLabel: Record<ConnectionStatus, string> = {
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

function App() {
  const [selectedRole, setSelectedRole] = useState<Role | null>(null)
  const [activeRole, setActiveRole] = useState<Role | null>(null)
  const [connectionStatus, setConnectionStatus] = useState<ConnectionStatus>(
      webSocketUrl ? 'connecting' : 'unavailable',
    )
    const [requestText, setRequestText] = useState('')
    const [isQueued, setIsQueued] = useState(false)
    const [match, setMatch] = useState<MatchMessage | null>(null)
    const [notice, setNotice] = useState(
      webSocketUrl ? '' : '本番の接続先が設定されていません。',
    )
    const [nextBatchAt, setNextBatchAt] = useState<number | null>(null)
    const [serverTimeOffset, setServerTimeOffset] = useState(0)
    const [clockNow, setClockNow] = useState<number | null>(null)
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
        webSocket.onopen = () => {
          if (disposed) {
            webSocket.close()
            return
          }

          reconnectDelay = 1000
          setConnectionStatus('connected')
          setNotice('')
        }

        webSocket.onmessage = (event) => {
          let payload: unknown
          try {
            payload = JSON.parse(String(event.data))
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
              }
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
          setIsQueued(false)
          setMatch(null)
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

    useEffect(() => {
      const clockTimer = window.setInterval(() => setClockNow(Date.now()), 1000)
      return () => window.clearInterval(clockTimer)
    }, [])

    const sendClientMessage = (message: ClientMessage) => {
      const webSocket = webSocketRef.current
      if (webSocket?.readyState !== WebSocket.OPEN) {
        setNotice('サーバーに接続してから操作してください。')
        return false
      }

      webSocket.send(JSON.stringify(message))
      return true
    }

    const joinRequesterQueue = (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault()
      const characterCount = Array.from(requestText).length
      if (!requestText.trim() || characterCount > REQUEST_TEXT_MAX_LENGTH) {
        return
      }

      if (sendClientMessage({ type: 'join_requester', text: requestText })) {
        setIsQueued(true)
        setNotice('')
      }
    }

    const joinPainterPool = () => {
      if (sendClientMessage({ type: 'join_painter' })) {
        setIsQueued(true)
        setNotice('')
      }
    }

    const leaveQueue = () => {
      if (sendClientMessage({ type: 'leave_queue' })) {
        setIsQueued(false)
        setNotice('待機をキャンセルしました。')
      }
    }

    const backToRoleSelection = () => {
      setActiveRole(null)
      setNotice('')
    }

    const characterCount = Array.from(requestText).length
    const canJoinRequester = requestText.trim().length > 0 &&
      characterCount <= REQUEST_TEXT_MAX_LENGTH &&
      connectionStatus === 'connected'
    const nextBatchCountdown = nextBatchAt === null || clockNow === null
      ? null
      : Math.max(0, nextBatchAt - clockNow)
    const matchCountdown = match === null
      ? null
      : clockNow === null
        ? null
        : Math.max(0, match.endsAt - (clockNow + serverTimeOffset))

    return (
      <div className="app-shell">
        <header className="topbar">
          <a className="wordmark" href="." aria-label="180秒コミッション ホーム">
            <span className="wordmark-mark" aria-hidden="true">180</span>
            <span>秒コミッション</span>
          </a>
          <div className="topbar-status" aria-live="polite">
            <span className={`connection-dot is-${connectionStatus}`} aria-hidden="true" />
            <span>{connectionLabel[connectionStatus]}</span>
          </div>
          <span className="topbar-note">一枚の絵を、三分で。</span>
        </header>

        <main className="main-content">
          {activeRole === null ? (
            <section className="role-screen" aria-labelledby="page-title">
              <div className="intro-copy">
                <p className="eyebrow"><span className="eyebrow-dot" /> 役割を選択</p>
                <h1 id="page-title">描いてほしい人も、<br />描きたい人も。</h1>
                <p className="intro-description">
                  依頼と一枚の絵を、180秒でつなぐコミッションです。
                </p>
              </div>

              <div className="role-picker" aria-label="参加する役割">
                <button
                  className={`role-option requester-option${selectedRole === 'requester' ? ' is-selected' : ''}`}
                  type="button"
                  aria-pressed={selectedRole === 'requester'}
                  onClick={() => setSelectedRole('requester')}
                >
                  <span className="role-number">01</span>
                  <span className="role-title">依頼する</span>
                  <span className="role-description">お題を送って、絵を受け取る</span>
                  <span className="role-arrow" aria-hidden="true">↗</span>
                </button>
                <button
                  className={`role-option painter-option${selectedRole === 'painter' ? ' is-selected' : ''}`}
                  type="button"
                  aria-pressed={selectedRole === 'painter'}
                  onClick={() => setSelectedRole('painter')}
                >
                  <span className="role-number">02</span>
                  <span className="role-title">絵を描く</span>
                  <span className="role-description">お題を受けて、三分で描く</span>
                  <span className="role-arrow" aria-hidden="true">↗</span>
                </button>
              </div>

              <div className="continue-row">
                <button
                  className="continue-button"
                  type="button"
                  disabled={selectedRole === null}
                  onClick={() => setActiveRole(selectedRole)}
                >
                  この役割で進む <span aria-hidden="true">→</span>
                </button>
                <span className="round-note"><span>30</span> 秒ごとに抽選</span>
              </div>
            </section>
          ) : (
            <section className="role-screen session-screen" aria-labelledby="page-title">
              <div className="session-heading">
                <p className="eyebrow"><span className="eyebrow-dot" />
                  {activeRole === 'requester' ? '依頼側' : '絵描き側'}
                </p>
                <h1 id="page-title">{activeRole === 'requester' ? 'お題を届ける' : 'お題を待つ'}</h1>
                <p className="intro-description">
                  {activeRole === 'requester'
                    ? '描いてほしい内容を入力して、抽選に参加します。'
                    : '待機して、届いたお題を180秒で描きます。'}
                </p>
              </div>

              <div className="session-status" aria-live="polite">
                <span className="session-status-label">接続</span>
                <span>{connectionLabel[connectionStatus]}</span>
                {nextBatchCountdown !== null && (
                  <span className="batch-countdown">
                    次回抽選まで <strong>{formatDuration(nextBatchCountdown)}</strong>
                  </span>
                )}
              </div>

              {notice && <p className="session-notice" role="status">{notice}</p>}

              {match ? (
                <section className={`match-panel${match.role === 'painter' ? ' painter-match' : ''}`} aria-live="polite">
                  <div className="match-panel-topline">
                    <span>{match.role === 'requester' ? '依頼を届けました' : 'お題が届きました'}</span>
                    <span className="match-id">MATCH {match.matchId.slice(0, 8)}</span>
                  </div>
                  {match.role === 'painter' ? (
                    <p className="match-prompt">{match.text}</p>
                  ) : (
                    <p className="match-prompt requester-prompt">絵描きが制作しています。</p>
                  )}
                  <div className="match-timer-row">
                    <span>{match.role === 'painter' ? '残り時間' : '制作終了予定まで'}</span>
                    <strong>{formatDuration(matchCountdown ?? DRAWING_DURATION_MS)}</strong>
                  </div>
                </section>
              ) : isQueued ? (
                <section className="waiting-panel" aria-live="polite">
                  <span className="waiting-mark" aria-hidden="true">{activeRole === 'requester' ? '01' : '02'}</span>
                  <div>
                    <p className="waiting-kicker">WAITING FOR THE NEXT DRAW</p>
                    <h2>{activeRole === 'requester' ? '抽選を待っています' : 'お題を待っています'}</h2>
                    <p>マッチすると、この画面に通知されます。</p>
                  </div>
                  <button className="secondary-button" type="button" onClick={leaveQueue}>
                    待機をキャンセル
                  </button>
                </section>
              ) : activeRole === 'requester' ? (
                <form className="request-form" onSubmit={joinRequesterQueue}>
                  <label htmlFor="request-text">依頼文</label>
                  <textarea
                    id="request-text"
                    value={requestText}
                    onChange={(event) => setRequestText(event.target.value)}
                    placeholder="例：雨上がりの窓辺で眠る白い猫"
                    rows={4}
                    aria-describedby="request-meta"
                  />
                  <div className={`request-meta${characterCount > REQUEST_TEXT_MAX_LENGTH ? ' is-over-limit' : ''}`} id="request-meta">
                    <span>100文字以内</span>
                    <span>{characterCount} / {REQUEST_TEXT_MAX_LENGTH}</span>
                  </div>
                  <button className="continue-button" type="submit" disabled={!canJoinRequester}>
                    抽選に参加 <span aria-hidden="true">→</span>
                  </button>
                </form>
              ) : (
                <section className="painter-ready">
                  <div className="ready-mark" aria-hidden="true">
                    {DRAWING_DURATION_MS / 1000}<span>sec</span>
                  </div>
                  <p>参加すると、次の抽選からマッチング対象になります。</p>
                  <button
                    className="continue-button"
                    type="button"
                    disabled={connectionStatus !== 'connected'}
                    onClick={joinPainterPool}
                  >
                    待機を開始 <span aria-hidden="true">→</span>
                  </button>
                </section>
              )}

              {!isQueued && !match && (
                <button className="back-button" type="button" onClick={backToRoleSelection}>
                  <span aria-hidden="true">←</span> 役割選択へ戻る
                </button>
              )}
            </section>
          )}
        </main>

        <footer className="footer-bar">
          <span>180 SEC COMMISSION</span>
          <span>REQUEST × DRAW</span>
        </footer>
      </div>
    )
  }

export default App
