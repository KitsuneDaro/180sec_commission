import type { FormEvent } from 'react'
import type { ConnectionStatus, MatchMessage, Role } from '../../types/app'
import { DrawingWorkspace } from './DrawingWorkspace'
import { MatchPanel } from './MatchPanel'
import { PainterReady } from './PainterReady'
import { ReceivedDrawing } from './ReceivedDrawing'
import { RequestForm } from './RequestForm'
import { SessionStatus } from './SessionStatus'
import { WaitingPanel } from './WaitingPanel'

type SessionScreenProps = {
  role: Role
  connectionStatus: ConnectionStatus
  nextBatchCountdown: number | null
  notice: string
  match: MatchMessage | null
  matchCountdown: number | null
  deliveryErrorVersion: number
  deliveredImage: Uint8Array | null
  lastDeliveredImage: Uint8Array | null
  isQueued: boolean
  requestText: string
  characterCount: number
  canJoinRequester: boolean
  onRequestTextChange: (text: string) => void
  onRequestSubmit: (event: FormEvent<HTMLFormElement>) => void
  onJoinPainter: () => void
  onLeaveQueue: () => void
  onDeliverDrawing: (frame: Uint8Array) => boolean
  onDrawingError: (message: string) => void
  onBackToRoleSelection: () => void
}

export function SessionScreen({
  role,
  connectionStatus,
  nextBatchCountdown,
  notice,
  match,
  matchCountdown,
  deliveryErrorVersion,
  deliveredImage,
  lastDeliveredImage,
  isQueued,
  requestText,
  characterCount,
  canJoinRequester,
  onRequestTextChange,
  onRequestSubmit,
  onJoinPainter,
  onLeaveQueue,
  onDeliverDrawing,
  onDrawingError,
  onBackToRoleSelection,
}: SessionScreenProps) {
  const isPainterDrawing = role === 'painter' && match?.role === 'painter'
  const isRequesterReceived = role === 'requester' && deliveredImage !== null && match === null
  const isPainterCompleted = role === 'painter' && deliveredImage !== null && match === null && !isQueued
  return (
    <section
      className={`role-screen session-screen${isPainterDrawing ? ' is-drawing' : ''}${isRequesterReceived ? ' is-received' : ''}${isPainterCompleted ? ' is-completed' : ''}`}
      aria-labelledby="page-title"
    >
      <div className="session-heading">
        <p className="eyebrow"><span className="eyebrow-dot" />
          {role === 'requester' ? '依頼側' : '絵描き側'}
        </p>
        <h1 id="page-title">{role === 'requester' ? 'お題を届ける' : 'お題を待つ'}</h1>
        <p className="intro-description">
          {role === 'requester'
            ? '描いてほしい内容を入力して、抽選に参加します。'
            : '待機して、届いたお題を180秒で描きます。'}
        </p>
      </div>

      <SessionStatus
        connectionStatus={connectionStatus}
        nextBatchCountdown={nextBatchCountdown}
      />

      {notice && !isPainterDrawing && !isRequesterReceived && (
        <p className="session-notice" role="status">{notice}</p>
      )}

      {match ? (
        match.role === 'painter' ? (
          <DrawingWorkspace
            match={match}
            remainingMs={matchCountdown ?? 0}
            notice={notice}
            deliveryErrorVersion={deliveryErrorVersion}
            onDeliver={onDeliverDrawing}
            onError={onDrawingError}
          />
        ) : (
          <MatchPanel match={match} matchCountdown={matchCountdown} />
        )
      ) : isQueued ? (
        <>
          {lastDeliveredImage && (
            <ReceivedDrawing
              image={lastDeliveredImage}
              title="前回の作品"
              compact
            />
          )}
          <div className={`queue-content${role === 'requester' ? ' requester-queue' : ''}`}>
            <WaitingPanel role={role} onLeaveQueue={onLeaveQueue} />
            {role === 'requester' && (
              <RequestForm
                requestText={requestText}
                characterCount={characterCount}
                canJoin={canJoinRequester}
                isQueued
                onRequestTextChange={onRequestTextChange}
                onSubmit={onRequestSubmit}
              />
            )}
          </div>
        </>
      ) : role === 'requester' ? (
        <>
          {lastDeliveredImage && (
            <ReceivedDrawing
              image={lastDeliveredImage}
              title={deliveredImage ? '絵が届きました' : '前回の作品'}
              celebration={deliveredImage !== null}
            />
          )}
          <RequestForm
            requestText={requestText}
            characterCount={characterCount}
            canJoin={canJoinRequester}
            onRequestTextChange={onRequestTextChange}
            onSubmit={onRequestSubmit}
          />
        </>
      ) : (
        <>
          {lastDeliveredImage && (
            <ReceivedDrawing
              image={lastDeliveredImage}
              title={deliveredImage ? '納品しました' : '前回の作品'}
              celebration={deliveredImage !== null}
            />
          )}
          <PainterReady
            connectionStatus={connectionStatus}
            onJoin={onJoinPainter}
          />
        </>
      )}

      {!isQueued && !match && (
        <button className="back-button" type="button" onClick={onBackToRoleSelection}>
          <span aria-hidden="true">←</span> 役割選択へ戻る
        </button>
      )}
    </section>
  )
}
