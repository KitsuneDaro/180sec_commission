import type { Role } from '../../types/app'

type RoleSelectionProps = {
  selectedRole: Role | null
  onSelectRole: (role: Role) => void
  onContinue: () => void
}

export function RoleSelection({
  selectedRole,
  onSelectRole,
  onContinue,
}: RoleSelectionProps) {
  return (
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
          onClick={() => onSelectRole('requester')}
        >
          <span className="role-number">01</span>
          <span className="role-title">依頼する</span>
          <span className="role-description">依頼を送って、絵を受け取る</span>
          <span className="role-arrow" aria-hidden="true">↗</span>
        </button>
        <button
          className={`role-option painter-option${selectedRole === 'painter' ? ' is-selected' : ''}`}
          type="button"
          aria-pressed={selectedRole === 'painter'}
          onClick={() => onSelectRole('painter')}
        >
          <span className="role-number">02</span>
          <span className="role-title">絵を描く</span>
          <span className="role-description">依頼を受けて、三分で描く</span>
          <span className="role-arrow" aria-hidden="true">↗</span>
        </button>
      </div>

      <div className="continue-row">
        <button
          className="continue-button"
          type="button"
          disabled={selectedRole === null}
          onClick={onContinue}
        >
          この役割で進む <span aria-hidden="true">→</span>
        </button>
        <span className="round-note"><span>30</span> 秒ごとに抽選</span>
      </div>
    </section>
  )
}
