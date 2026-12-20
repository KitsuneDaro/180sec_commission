import { connectionLabel } from '../../hooks/useWebSocketSession'
import type { ConnectionStatus } from '../../types/app'

type AppHeaderProps = {
  connectionStatus: ConnectionStatus
}

export function AppHeader({ connectionStatus }: AppHeaderProps) {
  return (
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
  )
}
