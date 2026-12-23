import * as THREE from 'three'

export type GpuDrawingRenderer = {
  scene: THREE.Scene
  camera: THREE.OrthographicCamera
  texture: THREE.CanvasTexture
  renderer: THREE.WebGLRenderer
}

export const createGpuDrawingRenderer = (): GpuDrawingRenderer | null => {
  try {
    const rendererCanvas = document.createElement('canvas')
    const renderer = new THREE.WebGLRenderer({
      canvas: rendererCanvas,
      alpha: false,
      antialias: false,
    })
    renderer.setSize(512, 512, false)
    const scene = new THREE.Scene()
    const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1)
    const texture = new THREE.CanvasTexture(document.createElement('canvas'))
    texture.flipY = true
    texture.minFilter = THREE.NearestFilter
    texture.magFilter = THREE.NearestFilter
    texture.colorSpace = THREE.SRGBColorSpace
    const material = new THREE.MeshBasicMaterial({ map: texture })
    scene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material))
    return { scene, camera, texture, renderer }
  } catch {
    return null
  }
}

export const renderGpuComposite = (
  gpu: GpuDrawingRenderer,
  composite: HTMLCanvasElement,
): HTMLCanvasElement => {
  gpu.texture.image = composite
  gpu.texture.needsUpdate = true
  gpu.renderer.render(gpu.scene, gpu.camera)
  return gpu.renderer.domElement
}
