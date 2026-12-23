import { useEffect, useState, type FormEvent } from 'react'
import { DRAWING_DURATION_MS, REQUEST_TEXT_MAX_LENGTH } from '@shared/protocol'
import { AppFooter } from './components/layout/AppFooter'
import { AppHeader } from './components/layout/AppHeader'
import { RoleSelection } from './components/role/RoleSelection'
import { SessionScreen } from './components/session/SessionScreen'
import { useWebSocketSession } from './hooks/useWebSocketSession'
import type { Role } from './types/app'
import './App.css'

function App() {
  const [selectedRole, setSelectedRole] = useState<Role | null>(null)
  const [activeRole, setActiveRole] = useState<Role | null>(null)
  const [requestText, setRequestText] = useState('')
  const [clockNow, setClockNow] = useState<number | null>(null)

  const {
    connectionStatus,
    isQueued,
    match,
    notice,
    deliveredImage,
    lastDeliveredImage,
    deliveryErrorVersion,
    nextBatchAt,
    serverTimeOffset,
    setIsQueued,
    setNotice,
    clearDeliveredImage,
    clearDeliveryImages,
    sendClientMessage,
    sendBinaryFrame,
  } = useWebSocketSession()

  useEffect(() => {
    const clockTimer = window.setInterval(() => setClockNow(Date.now()), 1000)
    return () => window.clearInterval(clockTimer)
  }, [])

  useEffect(() => {
    if (!notice) return
    const noticeTimer = window.setTimeout(() => setNotice(''), 3500)
    return () => window.clearTimeout(noticeTimer)
  }, [notice, setNotice])

  const joinRequesterQueue = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const characterCount = Array.from(requestText).length
    if (!requestText.trim() || characterCount > REQUEST_TEXT_MAX_LENGTH) {
      return
    }

    const message = isQueued
      ? { type: 'update_requester' as const, text: requestText }
      : { type: 'join_requester' as const, text: requestText }
    if (sendClientMessage(message)) {
      if (!isQueued) clearDeliveredImage()
      setIsQueued(true)
      setNotice(isQueued ? '依頼内容を更新しました。抽選待ちは継続しています。' : '')
    }
  }

  const joinPainterPool = () => {
    if (sendClientMessage({ type: 'join_painter' })) {
      clearDeliveredImage()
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
    clearDeliveryImages()
    setIsQueued(false)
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
      <AppHeader connectionStatus={connectionStatus} />

      <main className="main-content">
        {notice && (
          <div className="session-toast" role="status" aria-live="polite">
            {notice}
          </div>
        )}
        {activeRole === null ? (
          <RoleSelection
            selectedRole={selectedRole}
            onSelectRole={setSelectedRole}
            onContinue={() => setActiveRole(selectedRole)}
          />
        ) : (
          <SessionScreen
            role={activeRole}
            connectionStatus={connectionStatus}
            nextBatchCountdown={nextBatchCountdown}
            match={match}
            matchCountdown={matchCountdown ?? DRAWING_DURATION_MS}
            deliveryErrorVersion={deliveryErrorVersion}
            deliveredImage={deliveredImage}
            lastDeliveredImage={lastDeliveredImage}
            isQueued={isQueued}
            requestText={requestText}
            characterCount={characterCount}
            canJoinRequester={canJoinRequester}
            onRequestTextChange={setRequestText}
            onRequestSubmit={joinRequesterQueue}
            onJoinPainter={joinPainterPool}
            onLeaveQueue={leaveQueue}
            onDeliverDrawing={sendBinaryFrame}
            onDrawingError={setNotice}
            onBackToRoleSelection={backToRoleSelection}
          />
        )}
      </main>

      <AppFooter />
    </div>
  )
}

export default App
