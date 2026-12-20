import { formatDuration } from '../../utils/format'
import { connectionLabel } from '../../hooks/useWebSocketSession'
import type { ConnectionStatus } from '../../types/app'

type SessionStatusProps = {
  connectionStatus: ConnectionStatus
  nextBatchCountdown: number | null
}

export function SessionStatus({
  connectionStatus,
  nextBatchCountdown,
}: SessionStatusProps) {
  return (
    <div className="session-status" aria-live="polite">
      <span className="session-status-label">接続</span>
      <span>{connectionLabel[connectionStatus]}</span>
      {nextBatchCountdown !== null && (
        <span className="batch-countdown">
          次回抽選まで <strong>{formatDuration(nextBatchCountdown)}</strong>
        </span>
      )}
    </div>
  )
}
