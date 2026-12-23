import { useEffect, useRef } from 'react'
import { CANVAS_HEIGHT, CANVAS_WIDTH } from '@shared/protocol'
import { oneBitImageToRgba } from '../../utils/imageCodec'

type ReceivedDrawingProps = {
  image: Uint8Array
}

export function ReceivedDrawing({ image }: ReceivedDrawingProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)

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

  return (
    <section className="received-drawing" aria-live="polite">
      <h2>絵が届きました</h2>
      <canvas
        ref={canvasRef}
        className="received-canvas"
        width={CANVAS_WIDTH}
        height={CANVAS_HEIGHT}
        aria-label="納品された白黒イラスト"
      />
    </section>
  )
}
