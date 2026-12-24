import * as T from "three"
import { texture } from "./track.ts"

// Cylinder coordinates of the sun in sky.webp, and the matching key light.
export const panoramaWidth = 2.7
export const panoramaCenter = 0.222
const azimuth = ((panoramaCenter - 0.062) * Math.PI * 2) / panoramaWidth
const disk = new T.Vector3(Math.sin(azimuth), 0.14, -Math.cos(azimuth))
// Raise the key a little above the visible disk to keep long shadows readable.
export const sunDirection = disk.clone().setY(0.3).normalize()

export function projectedSun(camera: T.Camera): [number, number] {
  const point = disk.clone().transformDirection(camera.matrixWorldInverse)
  if (point.z >= -0.05) return [-1, -1]
  point.applyMatrix4(camera.projectionMatrix)
  return [0.5 + 0.5 * point.x, 0.5 + 0.5 * point.y]
}

// A small, seamless lighting map for the clear sky, sandstone and dark road.
// Three prefilters this panorama for the different roughnesses on the hull.
export function canyonLight() {
  const map = texture(512, 256, c => {
    const sky = c.createLinearGradient(0, 0, 0, 256)
    sky.addColorStop(0, "#216fb6")
    sky.addColorStop(0.35, "#63c8ff")
    sky.addColorStop(0.46, "#ffe4bd")
    sky.addColorStop(0.51, "#ff9963")
    sky.addColorStop(0.63, "#632c26")
    sky.addColorStop(0.64, "#171b30")
    sky.addColorStop(1, "#394258")
    c.fillStyle = sky
    c.fillRect(0, 0, 512, 256)
    for (let x = 0; x < 512; x += 4) {
      const elevation = 12 * Math.sin((x * Math.PI) / 64) + 7 * Math.cos((x * Math.PI) / 16)
      c.fillStyle = x % 32 === 0 ? "#854139" : "#ac5340"
      c.fillRect(x, 125 + elevation, 4, 38 - elevation)
    }
  })
  map.mapping = T.EquirectangularReflectionMapping
  return map
}

// Centre the shadow camera a little ahead of the pilot. Snap its centre to
// texels in the sun's view so the moving shadow map doesn't crawl on the road.
export function sunlight() {
  const across = new T.Vector3(sunDirection.z, 0, -sunDirection.x).normalize()
  const vertical = new T.Vector3().crossVectors(sunDirection, across)
  const target = new T.Vector3()
  const radius = 86
  function follow(origin: T.Vector3, forward: T.Vector3, size: number) {
    target.copy(origin).addScaledVector(forward, 37)
    const step = (2 * radius) / size
    for (const axis of [across, vertical]) {
      const offset = target.dot(axis)
      target.addScaledVector(axis, Math.round(offset / step) * step - offset)
    }
    return {
      color: 0xffd09f,
      intensity: 4.0,
      position: target.clone().addScaledVector(sunDirection, 320).toArray(),
      castShadow: true,
      shadowSize: size,
      shadowBias: -0.00016
    }
  }
  function aim(scene: T.Scene) {
    const sun = scene.children.find(item => item instanceof T.DirectionalLight)
    if (!sun) return
    sun.target.position.copy(target)
    sun.target.updateMatrixWorld()
    const camera = sun.shadow.camera
    if (camera.right === radius) return
    sun.shadow.normalBias = 0.055
    camera.left = camera.bottom = -radius
    camera.right = camera.top = radius
    camera.near = 1
    camera.far = 560
    camera.updateProjectionMatrix()
  }
  return { follow, aim }
}

// Contact shade and the light cast by both jets share one draw per racer.
export function groundLight() {
  const map = texture(256, 512, c => {
    function ellipse(x: number, y: number, w: number, h: number, color: string) {
      c.save()
      c.translate(x, y)
      c.scale(w, h)
      const fade = c.createRadialGradient(0, 0, 0, 0, 0, 1)
      fade.addColorStop(0, color)
      fade.addColorStop(1, color.slice(0, 7) + "00")
      c.fillStyle = fade
      c.fillRect(-1, -1, 2, 2)
      c.restore()
    }
    ellipse(128, 184, 128, 176, "#030619e8")
    for (const x of [105, 151]) {
      ellipse(x, 348, 70, 160, "#0079ff87")
      ellipse(x, 336, 27, 93, "#00eaffb8")
    }
  })
  return {
    material: new T.MeshBasicMaterial({ map, transparent: true, depthWrite: false }),
    geometry: new T.PlaneGeometry(6, 12).rotateX(-Math.PI / 2).translate(0, 0, 1.7)
  }
}
