import { useEffect, useRef, useState, type PointerEvent } from 'react'
import * as THREE from 'three'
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

type DrawingTool = 'pen' | 'eyedropper' | 'bucket'
type LayerVisibility = 'visible' | 'draft' | 'hidden'
type LayerState = { name: string; visibility: LayerVisibility }
type CanvasPoint = { x: number; y: number }

const INITIAL_LAYERS: LayerState[] = [
  { name: 'レイヤー1', visibility: 'visible' },
  { name: 'レイヤー2', visibility: 'visible' },
  { name: 'レイヤー3', visibility: 'visible' },
  { name: 'レイヤー4', visibility: 'visible' },
  { name: 'レイヤー5', visibility: 'visible' },
]

const toneToGray = (tone: number) => 255 - Math.round((255 * tone) / 8)

const grayToTone = (gray: number) => {
  if (gray <= 0) return 8
  if (gray >= 255) return 0
  let closest = 1
  let closestDistance = Number.POSITIVE_INFINITY
  for (let tone = 1; tone <= 7; tone += 1) {
    const distance = Math.abs(toneToGray(tone) - gray)
    if (distance < closestDistance) {
      closestDistance = distance
      closest = tone
    }
  }
  return closest
}

export function DrawingWorkspace({
  match,
  remainingMs,
  deliveryErrorVersion,
  onDeliver,
  onError,
}: DrawingWorkspaceProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const layerCanvasRef = useRef<HTMLCanvasElement[]>([])
  const isDrawingRef = useRef(false)
  const lastPointRef = useRef<CanvasPoint | null>(null)
  const lastPressureRef = useRef(0.5)
  const toolRef = useRef<DrawingTool>('pen')
  const eraserEnabledRef = useRef(false)
  const gpuRendererRef = useRef<THREE.WebGLRenderer | null>(null)
  const gpuSceneRef = useRef<THREE.Scene | null>(null)
  const gpuCameraRef = useRef<THREE.OrthographicCamera | null>(null)
  const gpuTextureRef = useRef<THREE.CanvasTexture | null>(null)
  const [tool, setTool] = useState<DrawingTool>('pen')
  const [eraserEnabled, setEraserEnabled] = useState(false)
  const [activeLayer, setActiveLayer] = useState(0)
  const [layers, setLayers] = useState<LayerState[]>(INITIAL_LAYERS)
  const [penSize, setPenSize] = useState(64)
  const [eraserSize, setEraserSize] = useState(256)
  const [tone, setTone] = useState(8)
  const [pendingDeliveryVersion, setPendingDeliveryVersion] = useState<number | null>(null)
  const isSending = pendingDeliveryVersion === deliveryErrorVersion

  useEffect(() => {
    layerCanvasRef.current = Array.from({ length: 5 }, () => {
      const layer = document.createElement('canvas')
      layer.width = CANVAS_WIDTH
      layer.height = CANVAS_HEIGHT
      return layer
    })
    try {
      const rendererCanvas = document.createElement('canvas')
      const renderer = new THREE.WebGLRenderer({
        canvas: rendererCanvas,
        alpha: false,
        antialias: false,
      })
      renderer.setSize(CANVAS_WIDTH, CANVAS_HEIGHT, false)
      const scene = new THREE.Scene()
      const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1)
      const texture = new THREE.CanvasTexture(document.createElement('canvas'))
      texture.flipY = true
      texture.minFilter = THREE.NearestFilter
      texture.magFilter = THREE.NearestFilter
      texture.colorSpace = THREE.SRGBColorSpace
      const material = new THREE.MeshBasicMaterial({ map: texture })
      const geometry = new THREE.PlaneGeometry(2, 2)
      scene.add(new THREE.Mesh(geometry, material))
      gpuRendererRef.current = renderer
      gpuSceneRef.current = scene
      gpuCameraRef.current = camera
      gpuTextureRef.current = texture
    } catch {
      gpuRendererRef.current = null
    }
    redrawCanvas()
  }, [])

  useEffect(() => {
    redrawCanvas()
  }, [layers])

  const getCanvasPoint = (event: PointerEvent<HTMLCanvasElement>): CanvasPoint => {
    const canvas = event.currentTarget
    const bounds = canvas.getBoundingClientRect()
    return {
      x: (event.clientX - bounds.left - canvas.clientLeft) * (canvas.width / canvas.clientWidth),
      y: (event.clientY - bounds.top - canvas.clientTop) * (canvas.height / canvas.clientHeight),
    }
  }

  const getVisibleComposite = (includeDraft = false): ImageData | null => {
    const canvas = document.createElement('canvas')
    canvas.width = CANVAS_WIDTH
    canvas.height = CANVAS_HEIGHT
    const context = canvas.getContext('2d')
    if (!context) return null
    context.imageSmoothingEnabled = false
    context.fillStyle = '#fff'
    context.fillRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT)
    for (let index = 0; index < layerCanvasRef.current.length; index += 1) {
      const visibility = layers[index]?.visibility
      if (visibility === 'hidden' || (visibility === 'draft' && !includeDraft)) continue
      context.globalAlpha = visibility === 'draft' ? 0.2 : 1
      context.drawImage(layerCanvasRef.current[index]!, 0, 0)
    }
    context.globalAlpha = 1
    return context.getImageData(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT)
  }

  const paintComposited = (context: CanvasRenderingContext2D, includeDraft: boolean) => {
    context.imageSmoothingEnabled = false
    context.fillStyle = '#fff'
    context.fillRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT)
    for (let index = 0; index < layerCanvasRef.current.length; index += 1) {
      const visibility = layers[index]?.visibility
      if (visibility === 'hidden' || (visibility === 'draft' && !includeDraft)) continue
      const layerContext = layerCanvasRef.current[index]?.getContext('2d')
      if (!layerContext) continue
      const source = layerContext.getImageData(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT)
      const output = context.createImageData(CANVAS_WIDTH, CANVAS_HEIGHT)
      for (let pixel = 0; pixel < source.data.length; pixel += 4) {
        const alpha = source.data[pixel + 3] ?? 0
        if (alpha === 0) continue
        const gray = source.data[pixel] ?? 255
        const sampledTone = gray === 0 ? 8 : grayToTone(gray)
        const density = sampledTone / 8
        const x = (pixel / 4) % CANVAS_WIDTH
        const y = Math.floor(pixel / 4 / CANVAS_WIDTH)
        const blockX = x % 4
        const blockY = y % 4
        const blockIndex = blockY * 4 + blockX
        const threshold = Math.round(density * 16)
        const dot = blockIndex < threshold
        const color = dot ? 0 : 255
        const offset = pixel
        output.data[offset] = color
        output.data[offset + 1] = color
        output.data[offset + 2] = color
        output.data[offset + 3] = visibility === 'draft' ? 51 : 255
      }
      const temp = document.createElement('canvas')
      temp.width = CANVAS_WIDTH
      temp.height = CANVAS_HEIGHT
      const tempContext = temp.getContext('2d')
      if (tempContext) tempContext.imageSmoothingEnabled = false
      tempContext?.putImageData(output, 0, 0)
      context.drawImage(temp, 0, 0)
    }
  }

  function redrawCanvas() {
    const canvas = canvasRef.current
    const context = canvas?.getContext('2d')
    if (!canvas || !context) return
    const compositeCanvas = document.createElement('canvas')
    compositeCanvas.width = CANVAS_WIDTH
    compositeCanvas.height = CANVAS_HEIGHT
    const compositeContext = compositeCanvas.getContext('2d')
    if (!compositeContext) return
    paintComposited(compositeContext, true)

    const renderer = gpuRendererRef.current
    const scene = gpuSceneRef.current
    const camera = gpuCameraRef.current
    const texture = gpuTextureRef.current
    if (renderer && scene && camera && texture) {
      texture.image = compositeCanvas
      texture.needsUpdate = true
      renderer.render(scene, camera)
      context.drawImage(renderer.domElement, 0, 0)
      return
    }
    context.drawImage(compositeCanvas, 0, 0)
  }

  const drawTo = (
    context: CanvasRenderingContext2D,
    point: CanvasPoint,
    event: PointerEvent<HTMLCanvasElement>,
  ) => {
    const pressure = event.pressure > 0 ? event.pressure : lastPressureRef.current
    const previous = lastPointRef.current
    const previousPressure = lastPressureRef.current
    if (previous) {
      drawPixelSegment(context, previous, point, previousPressure, pressure)
    }
    lastPointRef.current = point
    lastPressureRef.current = pressure
  }

  const stampHardPixelDisk = (
    image: ImageData,
    point: CanvasPoint,
    radius: number,
    color: number,
    erase: boolean,
  ) => {
    const hardRadius = Math.max(0.5, radius)
    const left = Math.max(0, Math.floor(point.x - hardRadius))
    const right = Math.min(CANVAS_WIDTH - 1, Math.ceil(point.x + hardRadius))
    const top = Math.max(0, Math.floor(point.y - hardRadius))
    const bottom = Math.min(CANVAS_HEIGHT - 1, Math.ceil(point.y + hardRadius))
    for (let y = top; y <= bottom; y += 1) {
      for (let x = left; x <= right; x += 1) {
        const dx = x + 0.5 - point.x
        const dy = y + 0.5 - point.y
        if (dx * dx + dy * dy > hardRadius * hardRadius) continue
        const offset = (y * CANVAS_WIDTH + x) * 4
        if (erase) {
          image.data[offset] = 0
          image.data[offset + 1] = 0
          image.data[offset + 2] = 0
          image.data[offset + 3] = 0
        } else {
          image.data[offset] = color
          image.data[offset + 1] = color
          image.data[offset + 2] = color
          image.data[offset + 3] = 255
        }
      }
    }
  }

  const drawHardPixelSegment = (
    context: CanvasRenderingContext2D,
    start: CanvasPoint,
    end: CanvasPoint,
    startPressure: number,
    endPressure: number,
  ) => {
    const image = context.getImageData(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT)
    const color = eraserEnabledRef.current ? 0 : toneToGray(tone)
    const baseSize = eraserEnabledRef.current ? eraserSize : penSize
    const startRadius = Math.max(0.5, (baseSize * (0.5 + startPressure)) / 2)
    const endRadius = Math.max(0.5, (baseSize * (0.5 + endPressure)) / 2)
    const dx = end.x - start.x
    const dy = end.y - start.y
    const steps = Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy))))
    for (let step = 0; step <= steps; step += 1) {
      const ratio = step / steps
      const point = {
        x: start.x + dx * ratio,
        y: start.y + dy * ratio,
      }
      const radius = startRadius + (endRadius - startRadius) * ratio
      stampHardPixelDisk(
        image,
        point,
        radius,
        color,
        eraserEnabledRef.current,
      )
    }
    context.putImageData(image, 0, 0)
  }

  function drawPixelSegment(
    context: CanvasRenderingContext2D,
    start: CanvasPoint,
    end: CanvasPoint,
    startPressure: number,
    endPressure: number,
  ) {
    drawHardPixelSegment(context, start, end, startPressure, endPressure)
  }

  const drawStrokePoint = (
    context: CanvasRenderingContext2D,
    point: CanvasPoint,
    event: PointerEvent<HTMLCanvasElement>,
  ) => {
    const pressure = event.pressure > 0 ? event.pressure : 0.5
    lastPressureRef.current = pressure
    const baseSize = eraserEnabledRef.current ? eraserSize : penSize
    const radius = Math.max(0.5, (baseSize * (0.5 + pressure)) / 2)
    const image = context.getImageData(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT)
    stampHardPixelDisk(
      image,
      point,
      radius,
      toneToGray(tone),
      eraserEnabledRef.current,
    )
    context.putImageData(image, 0, 0)
  }

  const handlePointerDown = (event: PointerEvent<HTMLCanvasElement>) => {
    if (isSending) return
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    const point = getCanvasPoint(event)
    const activeTool = toolRef.current

    if (activeTool === 'eyedropper') {
      const composite = getVisibleComposite(false)
      if (!composite) return
      const x = Math.max(0, Math.min(CANVAS_WIDTH - 1, Math.floor(point.x)))
      const y = Math.max(0, Math.min(CANVAS_HEIGHT - 1, Math.floor(point.y)))
      const offset = (y * CANVAS_WIDTH + x) * 4
      const red = composite.data[offset] ?? 255
      if (red < 128) setTone(8)
      else setTone(grayToTone(red))
      setTool('pen')
      toolRef.current = 'pen'
      setEraserEnabled(false)
      eraserEnabledRef.current = false
      return
    }

    if (activeTool === 'bucket') {
      fillBucket(point)
      return
    }

    isDrawingRef.current = true
    lastPointRef.current = point
    const layer = layerCanvasRef.current[activeLayer]
    const context = layer?.getContext('2d')
    if (!context) {
      onError('描画レイヤーを初期化できませんでした。')
      return
    }
    context.beginPath()
    context.moveTo(point.x, point.y)
    context.lineCap = 'round'
    context.lineJoin = 'round'
    if (eraserEnabledRef.current) {
      drawStrokePoint(context, point, event)
      redrawCanvas()
    } else {
      drawStrokePoint(context, point, event)
      redrawCanvas()
    }
  }

  const handlePointerMove = (event: PointerEvent<HTMLCanvasElement>) => {
    if (!isDrawingRef.current) return
    event.preventDefault()
    const layer = layerCanvasRef.current[activeLayer]
    const context = layer?.getContext('2d')
    if (!context) return
    const nativeEvent = event.nativeEvent as globalThis.PointerEvent & {
      getCoalescedEvents?: () => globalThis.PointerEvent[]
    }
    const events = nativeEvent.getCoalescedEvents?.() ?? [nativeEvent]
    for (const moveEvent of events) {
      const bounds = event.currentTarget.getBoundingClientRect()
      const point = {
        x: (moveEvent.clientX - bounds.left - event.currentTarget.clientLeft) * (event.currentTarget.width / event.currentTarget.clientWidth),
        y: (moveEvent.clientY - bounds.top - event.currentTarget.clientTop) * (event.currentTarget.height / event.currentTarget.clientHeight),
      }
      const pressure = moveEvent.pressure > 0 ? moveEvent.pressure : lastPressureRef.current
      const reactLikeEvent = { pressure } as PointerEvent<HTMLCanvasElement>
      drawTo(context, point, reactLikeEvent)
    }
    redrawCanvas()
  }

  const handlePointerEnd = (event: PointerEvent<HTMLCanvasElement>) => {
    isDrawingRef.current = false
    lastPointRef.current = null
    const layer = layerCanvasRef.current[activeLayer]
    const context = layer?.getContext('2d')
    if (context) context.globalCompositeOperation = 'source-over'
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
    if (!eraserEnabledRef.current) {
      redrawCanvas()
    }
  }

  const fillBucket = (point: CanvasPoint) => {
    if (layers[activeLayer]?.visibility !== 'visible') return
    const reference = getVisibleComposite(false)
    const layer = layerCanvasRef.current[activeLayer]
    const context = layer?.getContext('2d')
    if (!reference || !context) return
    const targetX = Math.max(0, Math.min(CANVAS_WIDTH - 1, Math.floor(point.x)))
    const targetY = Math.max(0, Math.min(CANVAS_HEIGHT - 1, Math.floor(point.y)))
    const targetOffset = (targetY * CANVAS_WIDTH + targetX) * 4
    const targetRed = reference.data[targetOffset] ?? 255
    const targetGreen = reference.data[targetOffset + 1] ?? 255
    const targetBlue = reference.data[targetOffset + 2] ?? 255
    const targetAlpha = reference.data[targetOffset + 3] ?? 255
    const fillRed = toneToGray(tone)
    const layerImage = context.getImageData(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT)
    const queue: number[] = [targetY * CANVAS_WIDTH + targetX]
    const visited = new Uint8Array(CANVAS_WIDTH * CANVAS_HEIGHT)

    const matchesTarget = (index: number) => {
      const offset = index * 4
      return Math.abs((reference.data[offset] ?? 0) - targetRed) <= 2 &&
        Math.abs((reference.data[offset + 1] ?? 0) - targetGreen) <= 2 &&
        Math.abs((reference.data[offset + 2] ?? 0) - targetBlue) <= 2 &&
        Math.abs((reference.data[offset + 3] ?? 0) - targetAlpha) <= 2
    }

    while (queue.length > 0) {
      const index = queue.pop()
      if (index === undefined || visited[index]) continue
      visited[index] = 1
      if (!matchesTarget(index)) continue
      const offset = index * 4
      if (eraserEnabledRef.current || tone === 0) {
        layerImage.data[offset + 3] = 0
      } else {
        layerImage.data[offset] = fillRed
        layerImage.data[offset + 1] = fillRed
        layerImage.data[offset + 2] = fillRed
        layerImage.data[offset + 3] = 255
      }
      const x = index % CANVAS_WIDTH
      const y = Math.floor(index / CANVAS_WIDTH)
      if (x > 0) queue.push(index - 1)
      if (x + 1 < CANVAS_WIDTH) queue.push(index + 1)
      if (y > 0) queue.push(index - CANVAS_WIDTH)
      if (y + 1 < CANVAS_HEIGHT) queue.push(index + CANVAS_WIDTH)
    }
    context.putImageData(layerImage, 0, 0)
    redrawCanvas()
  }

  const clearActiveCanvas = () => {
    const canvas = layerCanvasRef.current[activeLayer]
    const context = canvas?.getContext('2d')
    if (!context || isSending) return
    context.clearRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT)
    redrawCanvas()
  }

  const setLayerVisibility = (index: number, visibility: LayerVisibility) => {
    setLayers((current) => current.map((layer, layerIndex) =>
      layerIndex === index ? { ...layer, visibility } : layer,
    ))
  }

  const rotateLayerVisibility = (index: number) => {
    const visibility = layers[index]?.visibility ?? 'visible'
    const nextVisibility: LayerVisibility =
      visibility === 'visible' ? 'draft' :
      visibility === 'draft' ? 'hidden' :
      'visible'
    setLayerVisibility(index, nextVisibility)
  }

  const deliverDrawing = () => {
    const canvas = canvasRef.current
    const context = canvas?.getContext('2d')
    if (!canvas || !context || isSending || remainingMs <= 0) return
    try {
      const deliveryCanvas = document.createElement('canvas')
      deliveryCanvas.width = CANVAS_WIDTH
      deliveryCanvas.height = CANVAS_HEIGHT
      const deliveryContext = deliveryCanvas.getContext('2d')
      if (!deliveryContext) {
        throw new Error('Delivery canvas is unavailable')
      }
      paintComposited(deliveryContext, false)
      const pixels = deliveryContext.getImageData(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT)
      const frame = encodeImageFrame(pixelsToOneBitImage(pixels.data))
      if (onDeliver(frame)) setPendingDeliveryVersion(deliveryErrorVersion)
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
        <p className="match-prompt drawing-prompt">{match.text}</p>
        <div className="match-timer-row drawing-timer" aria-live="polite">
          <span>残り時間</span>
          <strong>{formatDuration(remainingMs)}</strong>
        </div>
      </div>

      <div className="drawing-tools" role="group" aria-label="描画ツール">
        {([
          ['pen', '描く'],
          ['eyedropper', 'スポイト'],
          ['bucket', 'バケツ'],
        ] as [DrawingTool, string][]).map(([value, label]) => (
          <button
            key={value}
            className="secondary-button"
            type="button"
            aria-pressed={tool === value}
            disabled={isSending || (value === 'bucket' && layers[activeLayer]?.visibility !== 'visible')}
            onClick={() => {
              toolRef.current = value
              setTool(value)
              if (value === 'pen') {
                setEraserEnabled(false)
                eraserEnabledRef.current = false
              }
            }}
          >
            {label}
          </button>
        ))}
        <label className="eraser-toggle">
          <input
            type="checkbox"
            checked={eraserEnabled}
            disabled={isSending}
            onChange={(event) => {
              const next = event.target.checked
              eraserEnabledRef.current = next
              setEraserEnabled(next)
              if (next) {
                toolRef.current = 'pen'
                setTool('pen')
              }
            }}
          />
          <span>消しゴム</span>
        </label>
        <button className="secondary-button" type="button" disabled={isSending} onClick={clearActiveCanvas}>
          全消去
        </button>
      </div>

      <div className="drawing-options" aria-label="ペンとトーン設定">
        <label>
          {eraserEnabled ? '消しゴムサイズ' : 'ペンサイズ'}
          {eraserEnabled ? (
            <input type="range" min="1" max="256" value={eraserSize} onChange={(event) => setEraserSize(Number(event.target.value))} />
          ) : (
            <input type="range" min="1" max="64" value={penSize} onChange={(event) => setPenSize(Number(event.target.value))} />
          )}
          <span>{eraserEnabled ? eraserSize : penSize}px</span>
        </label>
        <label>
          トーン濃度
          <input type="range" min="0" max="8" step="1" value={tone} onChange={(event) => setTone(Number(event.target.value))} />
          <span>{tone === 0 ? '消しゴム相当' : tone === 8 ? '濃' : `${tone}/8`}</span>
        </label>
      </div>

      <div className="drawing-layout">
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
        <div className="layer-panel" role="group" aria-label="レイヤー">
          {layers.map((layer, index) => (
            <div className={`layer-row${activeLayer === index ? ' is-active' : ''}`} key={layer.name}>
              <button type="button" className="layer-name" disabled={isSending} onClick={() => setActiveLayer(index)}>
                {index + 1}. {layer.name}
              </button>
              <button
                type="button"
                className={`layer-visibility is-${layer.visibility}`}
                aria-label={`${layer.name}: ${layer.visibility === 'visible' ? '表示' : layer.visibility === 'draft' ? '下書き表示' : '非表示'}`}
                title={layer.visibility === 'visible' ? '表示（クリックで下書き表示）' : layer.visibility === 'draft' ? '下書き表示（クリックで非表示）' : '非表示（クリックで表示）'}
                disabled={isSending}
                onClick={() => rotateLayerVisibility(index)}
              >
                {layer.visibility === 'visible' ? '●' : layer.visibility === 'draft' ? '◐' : '○'}
              </button>
            </div>
          ))}
        </div>
      </div>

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
