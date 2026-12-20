import { useState } from 'react'
import { DRAWING_DURATION_MS } from '@shared/protocol'
import './App.css'

type Role = 'requester' | 'painter'

function App() {
  const [selectedRole, setSelectedRole] = useState<Role | null>(null)
  const [activeRole, setActiveRole] = useState<Role | null>(null)

  return (
    <div className="app-shell">
      <header className="topbar">
        <a className="wordmark" href="." aria-label="180秒コミッション ホーム">
          <span className="wordmark-mark" aria-hidden="true">180</span>
          <span>秒コミッション</span>
        </a>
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
          <section className="role-screen role-ready" aria-labelledby="page-title">
            <p className="eyebrow"><span className="eyebrow-dot" /> 参加方法</p>
            <h1 id="page-title">{activeRole === 'requester' ? '依頼する' : '絵を描く'}</h1>
            <p className="intro-description">
              {activeRole === 'requester'
                ? '依頼を準備して、次の抽選に参加します。'
                : '待機して、届いたお題を180秒で描きます。'}
            </p>
            <div className="ready-mark" aria-hidden="true">
              {DRAWING_DURATION_MS / 1000}<span>sec</span>
            </div>
            <button
              className="back-button"
              type="button"
              onClick={() => setActiveRole(null)}
            >
              <span aria-hidden="true">←</span> 役割選択へ戻る
            </button>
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
