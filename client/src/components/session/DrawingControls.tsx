import type { DrawingTool, LayerVisibility } from './drawingTypes'

type DrawingControlsProps = {
  tool: DrawingTool
  eraserEnabled: boolean
  isSending: boolean
  activeLayerVisibility: LayerVisibility
  onToolChange: (tool: DrawingTool) => void
  onEraserChange: (enabled: boolean) => void
  onClearActiveLayer: () => void
}

export function DrawingControls({
  tool,
  eraserEnabled,
  isSending,
  activeLayerVisibility,
  onToolChange,
  onEraserChange,
  onClearActiveLayer,
}: DrawingControlsProps) {
  return (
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
        disabled={isSending}
        onClick={onClearActiveLayer}
      >
        全消去
      </button>
    </div>
  )
}
