import type { Role } from '../../types/app'

type WaitingPanelProps = {
  role: Role
  onLeaveQueue: () => void
}

export function WaitingPanel({ role, onLeaveQueue }: WaitingPanelProps) {
  return (
    <section className="waiting-panel" aria-live="polite">
      <span className="waiting-mark" aria-hidden="true">{role === 'requester' ? '01' : '02'}</span>
      <div>
        <p className="waiting-kicker">WAITING FOR THE NEXT DRAW</p>
        <h2>{role === 'requester' ? '抽選を待っています' : '依頼を待っています'}</h2>
        <p>マッチすると、この画面に通知されます。</p>
      </div>
      <button className="secondary-button" type="button" onClick={onLeaveQueue}>
        待機をキャンセル
      </button>
    </section>
  )
}
