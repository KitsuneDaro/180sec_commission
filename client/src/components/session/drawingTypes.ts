export type DrawingTool = 'pen' | 'eyedropper' | 'bucket'
export type LayerVisibility = 'visible' | 'draft' | 'hidden'
export type LayerState = { name: string; visibility: LayerVisibility }
export type CanvasPoint = { x: number; y: number }
