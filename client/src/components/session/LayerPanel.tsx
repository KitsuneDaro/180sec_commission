import type { LayerState } from './drawingTypes'

type LayerPanelProps = {
  layers: LayerState[]
  activeLayer: number
  isSending: boolean
  onActiveLayerChange: (index: number) => void
  onVisibilityRotate: (index: number) => void
}

export function LayerPanel({
  layers,
  activeLayer,
  isSending,
  onActiveLayerChange,
  onVisibilityRotate,
}: LayerPanelProps) {
  return (
    <div className="layer-panel" role="group" aria-label="レイヤー">
      {layers.map((_, displayIndex) => {
        const index = layers.length - displayIndex - 1
        const layer = layers[index]
        if (!layer) return null
        return (
        <div className={`layer-row${activeLayer === index ? ' is-active' : ''}`} key={layer.name}>
          <button
            type="button"
            className="layer-name"
            disabled={isSending}
            onClick={() => onActiveLayerChange(index)}
          >
            {index + 1}. {layer.name}
          </button>
          <button
            type="button"
            className={`layer-visibility is-${layer.visibility}`}
            aria-label={`${layer.name}: ${layer.visibility === 'visible' ? '表示' : layer.visibility === 'draft' ? '下書き表示' : '非表示'}`}
            title={layer.visibility === 'visible' ? '表示（クリックで下書き表示）' : layer.visibility === 'draft' ? '下書き表示（クリックで非表示）' : '非表示（クリックで表示）'}
            disabled={isSending}
            onClick={() => onVisibilityRotate(index)}
          >
            {layer.visibility === 'visible' ? '●' : layer.visibility === 'draft' ? '◐' : '○'}
          </button>
        </div>
        )
      })}
    </div>
  )
}
