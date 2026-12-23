import { useEffect, useRef, useState, type PointerEvent } from 'react'
import { CANVAS_HEIGHT, CANVAS_WIDTH } from '@shared/protocol'
import type { MatchMessage } from '../../types/app'
import { formatDuration } from '../../utils/format'
import { encodeImageFrame, pixelsToOneBitImage } from '../../utils/imageCodec'

type DrawingWorkspaceProps = {
  match: Extract<MatchMessage, { role: 'painter' }>
  remainingMs: number
  deliveryErrorVersion: number
  onDeliver: (frame: Uint8Array) => boolean
  onError: (message: string) => void
}

type DrawingTool = 'pen' | 'eraser'
type CanvasPoint = { x: number; y: number }

export function DrawingWorkspace({
  match,
  remainingMs,
  deliveryErrorVersion,
  onDeliver,
  onError,
}: DrawingWorkspaceProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const isDrawingRef = useRef(false)
  const [tool, setTool] = useState<DrawingTool>('pen')
  const [pendingDeliveryVersion, setPendingDeliveryVersion] = useState<number | null>(null)
  const isSending = pendingDeliveryVersion === deliveryErrorVersion

  useEffect(() => {
    const canvas = canvasRef.current
    const context = canvas?.getContext('2d')
    if (!canvas || !context) {
      return
    }
    context.fillStyle = '#fff'
    context.fillRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT)
  }, [])

  const getCanvasPoint = (event: PointerEvent<HTMLCanvasElement>): CanvasPoint => {
    const canvas = event.currentTarget
    const bounds = canvas.getBoundingClientRect()
    return {
      x: (event.clientX - bounds.left - canvas.clientLeft) * (canvas.width / canvas.clientWidth),
      y: (event.clientY - bounds.top - canvas.clientTop) * (canvas.height / canvas.clientHeight),
    }
  }

  const drawTo = (context: CanvasRenderingContext2D, point: CanvasPoint) => {
    context.lineTo(point.x, point.y)
    context.stroke()
  }

  const handlePointerDown = (event: PointerEvent<HTMLCanvasElement>) => {
    if (isSending) {
      return
    }
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    isDrawingRef.current = true
    const context = event.currentTarget.getContext('2d')
    if (!context) {
      onError('描画キャンバスを初期化できませんでした。')
      return
    }
    const point = getCanvasPoint(event)
    context.beginPath()
    context.moveTo(point.x, point.y)
    context.lineWidth = 12
    context.lineCap = 'round'
    context.lineJoin = 'round'
    context.strokeStyle = tool === 'pen' ? '#000' : '#fff'
    drawTo(context, point)
  }

  const handlePointerMove = (event: PointerEvent<HTMLCanvasElement>) => {
    if (!isDrawingRef.current) {
      return
    }
    event.preventDefault()
    const context = event.currentTarget.getContext('2d')
    if (context) {
      drawTo(context, getCanvasPoint(event))
    }
  }

  const handlePointerEnd = (event: PointerEvent<HTMLCanvasElement>) => {
    isDrawingRef.current = false
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
  }

  const clearCanvas = () => {
    const canvas = canvasRef.current
    const context = canvas?.getContext('2d')
    if (!canvas || !context || isSending) {
      return
    }
    context.fillStyle = '#fff'
    context.fillRect(0, 0, canvas.width, canvas.height)
  }

  const deliverDrawing = () => {
    const canvas = canvasRef.current
    const context = canvas?.getContext('2d')
    if (!canvas || !context || isSending || remainingMs <= 0) {
      return
    }
    try {
      const pixels = context.getImageData(0, 0, canvas.width, canvas.height)
      const frame = encodeImageFrame(pixelsToOneBitImage(pixels.data))
      if (onDeliver(frame)) {
        setPendingDeliveryVersion(deliveryErrorVersion)
      }
    } catch {
      onError('画像を送信データに変換できませんでした。')
    }
  }

  return (
    <section className="drawing-workspace" aria-label="描画画面">
      <div className="match-panel-topline drawing-match-topline">
        <span>お題が届きました</span>
        <span className="match-id">MATCH {match.matchId.slice(0, 8)}</span>
      </div>
      <div className="drawing-heading">
        <div>
          <p className="match-prompt drawing-prompt">{match.text}</p>
        </div>
        <div className="match-timer-row drawing-timer" aria-live="polite">
          <span>残り時間</span>
          <strong>{formatDuration(remainingMs)}</strong>
        </div>
      </div>

      <div className="drawing-tools" role="group" aria-label="描画ツール">
        <button
          className="secondary-button"
          type="button"
          aria-pressed={tool === 'pen'}
          disabled={isSending}
          onClick={() => setTool('pen')}
        >
          描く
        </button>
        <button
          className="secondary-button"
          type="button"
          aria-pressed={tool === 'eraser'}
          disabled={isSending}
          onClick={() => setTool('eraser')}
        >
          消しゴム
        </button>
        <button className="secondary-button" type="button" disabled={isSending} onClick={clearCanvas}>
          全消去
        </button>
      </div>

      <canvas
        ref={canvasRef}
        className="drawing-canvas"
        width={CANVAS_WIDTH}
        height={CANVAS_HEIGHT}
        aria-label={`${CANVAS_WIDTH}×${CANVAS_HEIGHT}の白黒キャンバス`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerEnd}
        onPointerCancel={handlePointerEnd}
      />

      <button
        className="continue-button drawing-deliver-button"
        type="button"
        disabled={isSending || remainingMs <= 0}
        onClick={deliverDrawing}
      >
        {isSending ? '送信中…' : '完成して納品'} <span aria-hidden="true">→</span>
      </button>
    </section>
  )
}
