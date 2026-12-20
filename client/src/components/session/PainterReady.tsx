import { DRAWING_DURATION_MS } from '@shared/protocol'
import type { ConnectionStatus } from '../../types/app'

type PainterReadyProps = {
  connectionStatus: ConnectionStatus
  onJoin: () => void
}

export function PainterReady({ connectionStatus, onJoin }: PainterReadyProps) {
  return (
    <section className="painter-ready">
      <div className="ready-mark" aria-hidden="true">
        {DRAWING_DURATION_MS / 1000}<span>sec</span>
      </div>
      <p>参加すると、次の抽選からマッチング対象になります。</p>
      <button
        className="continue-button"
        type="button"
        disabled={connectionStatus !== 'connected'}
        onClick={onJoin}
      >
        待機を開始 <span aria-hidden="true">→</span>
      </button>
    </section>
  )
}
