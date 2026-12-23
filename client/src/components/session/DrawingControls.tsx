import type { DrawingTool, LayerVisibility } from './drawingTypes'

type DrawingControlsProps = {
  tool: DrawingTool
  eraserEnabled: boolean
  isSending: boolean
  canUndo: boolean
  canRedo: boolean
  activeLayerVisibility: LayerVisibility
  onToolChange: (tool: DrawingTool) => void
  onEraserChange: (enabled: boolean) => void
  onUndo: () => void
  onRedo: () => void
  onClearActiveLayer: () => void
  onDeliver: () => void
  remainingMs: number
}

export function DrawingControls({
  tool,
  eraserEnabled,
  isSending,
  canUndo,
  canRedo,
  activeLayerVisibility,
  onToolChange,
  onEraserChange,
  onUndo,
  onRedo,
  onClearActiveLayer,
  onDeliver,
  remainingMs,
}: DrawingControlsProps) {
  return (
    <>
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
            disabled={isSending || (value === 'bucket' && activeLayerVisibility !== 'visible')}
            onClick={() => onToolChange(value)}
          >
            {label}
          </button>
        ))}
        <label className="eraser-toggle">
          <input
            type="checkbox"
            checked={eraserEnabled}
            disabled={isSending}
            onChange={(event) => onEraserChange(event.target.checked)}
          />
          <span>消しゴム</span>
        </label>
        <button
          className="secondary-button"
          type="button"
          disabled={isSending || !canUndo}
          onClick={onUndo}
        >
          UNDO
        </button>
        <button
          className="secondary-button"
          type="button"
          disabled={isSending || !canRedo}
          onClick={onRedo}
        >
          REDO
        </button>
      </div>
      <div className="drawing-actions" role="group" aria-label="キャンバス操作">
        <button
          className="secondary-button clear-layer-button"
          type="button"
          disabled={isSending}
          onClick={onClearActiveLayer}
        >
          全消去
        </button>
        <button
          className="continue-button drawing-deliver-button"
          type="button"
          disabled={isSending || remainingMs <= 0}
          onClick={onDeliver}
        >
          {isSending ? '送信中…' : '完成して納品'} <span aria-hidden="true">→</span>
        </button>
      </div>
    </>
  )
}
