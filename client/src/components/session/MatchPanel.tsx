import { DRAWING_DURATION_MS } from '@shared/protocol'
import type { MatchMessage } from '../../types/app'
import { formatDuration } from '../../utils/format'

type MatchPanelProps = {
  match: MatchMessage
  matchCountdown: number | null
}

export function MatchPanel({ match, matchCountdown }: MatchPanelProps) {
  return (
    <section className={`match-panel${match.role === 'painter' ? ' painter-match' : ''}`} aria-live="polite">
      <div className="match-panel-topline">
        <span>{match.role === 'requester' ? '依頼を届けました' : '依頼が届きました'}</span>
        <span className="match-id">MATCH {match.matchId.slice(0, 8)}</span>
      </div>
      {match.role === 'painter' ? (
        <p className="match-prompt">{match.text}</p>
      ) : (
        <p className="match-prompt requester-prompt">絵描きが制作しています。サイトは閉じないでください。</p>
      )}
      <div className="match-timer-row">
        <span>{match.role === 'painter' ? '残り時間' : '制作終了予定まで'}</span>
        <strong>{formatDuration(matchCountdown ?? DRAWING_DURATION_MS)}</strong>
      </div>
    </section>
  )
}
