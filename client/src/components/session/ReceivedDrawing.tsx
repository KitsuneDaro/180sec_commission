import { useEffect, useRef, useState } from 'react'
import { CANVAS_HEIGHT, CANVAS_WIDTH } from '@shared/protocol'
import { oneBitImageToRgba } from '../../utils/imageCodec'

type ReceivedDrawingProps = {
  image: Uint8Array
  title?: string
  celebration?: boolean
  compact?: boolean
}

const confettiPieces = Array.from({ length: 28 }, (_, index) => index)

export function ReceivedDrawing({
  image,
  title = '絵が届きました',
  celebration = false,
  compact = false,
}: ReceivedDrawingProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const [actionMessage, setActionMessage] = useState('')

  useEffect(() => {
    if (!actionMessage) return
    const actionMessageTimer = window.setTimeout(() => setActionMessage(''), 3500)
    return () => window.clearTimeout(actionMessageTimer)
  }, [actionMessage])

  useEffect(() => {
    const context = canvasRef.current?.getContext('2d')
    if (!context) {
      return
    }
    const imageData = new ImageData(
      new Uint8ClampedArray(oneBitImageToRgba(image)),
      CANVAS_WIDTH,
      CANVAS_HEIGHT,
    )
    context.putImageData(imageData, 0, 0)
  }, [image])

  const saveImage = async () => {
    const canvas = canvasRef.current
    if (!canvas) return
    try {
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
      if (!blob) {
        setActionMessage('画像を保存できませんでした。')
        return
      }
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = '180sec-commission.png'
      link.click()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
      setActionMessage('画像を保存しました。')
    } catch {
      setActionMessage('画像を保存できませんでした。')
    }
  }

  const copyImage = async () => {
    const canvas = canvasRef.current
    if (!canvas || !navigator.clipboard?.write || typeof ClipboardItem === 'undefined') {
      setActionMessage('このブラウザーでは画像コピーを利用できません。')
      return
    }
    try {
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
      if (!blob) {
        setActionMessage('画像をコピーできませんでした。')
        return
      }
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })])
      setActionMessage('画像をコピーしました。')
    } catch {
      setActionMessage('画像をコピーできませんでした。')
    }
  }

  return (
    <section className={`received-drawing${celebration ? ' is-celebrating' : ''}${compact ? ' is-compact' : ''}`} aria-live="polite">
      {actionMessage && (
        <div className="session-toast image-action-toast" role="status" aria-live="polite">
          {actionMessage}
        </div>
      )}
      <div className="received-artwork">
        <div className="received-artwork-actions" aria-label="画像操作">
          <button type="button" className="image-action-button" onClick={() => void saveImage()}>画像を保存</button>
          <button type="button" className="image-action-button" onClick={() => void copyImage()}>画像をコピー</button>
        </div>
        <canvas
          ref={canvasRef}
          className="received-canvas"
          width={CANVAS_WIDTH}
          height={CANVAS_HEIGHT}
          aria-label="納品された白黒イラスト"
        />
        {celebration && (
          <div className="delivery-confetti" aria-hidden="true">
            {confettiPieces.map((piece) => <span key={piece} className={`confetti-piece piece-${piece % 7}`} />)}
          </div>
        )}
      </div>
      <div className="received-drawing-caption">
        <h2>{title}</h2>
      </div>
    </section>
  )
}
