import type { FormEvent } from 'react'
import { REQUEST_TEXT_MAX_LENGTH } from '@shared/protocol'

type RequestFormProps = {
  requestText: string
  characterCount: number
  canJoin: boolean
  isQueued?: boolean
  onRequestTextChange: (text: string) => void
  onSubmit: (event: FormEvent<HTMLFormElement>) => void
}

export function RequestForm({
  requestText,
  characterCount,
  canJoin,
  isQueued = false,
  onRequestTextChange,
  onSubmit,
}: RequestFormProps) {
  return (
    <form className="request-form" onSubmit={onSubmit}>
      <label htmlFor="request-text">依頼文</label>
      <textarea
        id="request-text"
        value={requestText}
        onChange={(event) => onRequestTextChange(event.target.value)}
        placeholder="例：あなたの好きなキャラクターを描いてください！"
        rows={4}
        aria-describedby="request-meta"
      />
      <div className={`request-meta${characterCount > REQUEST_TEXT_MAX_LENGTH ? ' is-over-limit' : ''}`} id="request-meta">
        <span>30文字以内</span>
        <span>{characterCount} / {REQUEST_TEXT_MAX_LENGTH}</span>
      </div>
      <button className="continue-button" type="submit" disabled={!canJoin}>
        {isQueued ? '依頼を再送信' : '抽選に参加'} <span aria-hidden="true">→</span>
      </button>
    </form>
  )
}
