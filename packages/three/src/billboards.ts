/** Many small squares that face the camera, drawn as one object. */
import * as T from "three"
import type { Particles3D } from "arcadekit/particles"

export interface BillboardProps {
  /** What each of them shows, in place of a plain square. Whoever made it disposes of it. */
  readonly map?: T.Texture
  /** `"add"` makes what is behind them brighter, for sparks and flames. */
  readonly blend?: "normal" | "add"
}

const vertexShader = /* glsl */ `
attribute vec4 place;
attribute vec4 look;
attribute float size;
varying vec2 vAt;
varying vec4 vLook;
#include <common>
#include <fog_pars_vertex>
#include <logdepthbuf_pars_vertex>
void main() {
  vAt = uv;
  vLook = look;
  float c = cos(place.w), s = sin(place.w);
  vec4 mvPosition = modelViewMatrix * vec4(place.xyz, 1.0);
  mvPosition.xy += mat2(c, s, -s, c) * position.xy * size * length(modelMatrix[0].xyz);
  gl_Position = projectionMatrix * mvPosition;
  #include <logdepthbuf_vertex>
  #include <fog_vertex>
}`
const fragmentShader = /* glsl */ `
varying vec2 vAt;
varying vec4 vLook;
#ifdef PICTURED
  uniform sampler2D map;
#endif
#include <common>
#include <fog_pars_fragment>
#include <logdepthbuf_pars_fragment>
void main() {
  #include <logdepthbuf_fragment>
  gl_FragColor = vLook;
  #ifdef PICTURED
    gl_FragColor *= texture2D(map, vAt);
  #endif
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #ifdef ADDS
    // What only adds light gets darker in fog, and does not bring the color of the fog with it.
    vec3 fogColor = vec3(0.0);
  #endif
  #include <fog_fragment>
}`

/** The numbers of each square that go to the graphics card. */
const parts = { place: 4, look: 4, size: 1 }

function geometryFor(capacity: number) {
  const square = new T.PlaneGeometry(), geometry = new T.InstancedBufferGeometry()
  geometry.index = square.index
  geometry.setAttribute("position", square.getAttribute("position"))
  geometry.setAttribute("uv", square.getAttribute("uv"))
  for (const [name, length] of Object.entries(parts)) {
    const attribute = new T.InstancedBufferAttribute(new Float32Array(capacity * length), length)
    geometry.setAttribute(name, attribute.setUsage(T.DynamicDrawUsage))
  }
  return geometry
}

export function billboards({ map, blend }: BillboardProps) {
  let capacity = 64
  const material = new T.ShaderMaterial({
    vertexShader, fragmentShader, fog: true, transparent: true, depthWrite: false,
    uniforms: { ...T.UniformsUtils.clone(T.UniformsLib.fog), map: { value: null } },
    defines: { ...(map && { PICTURED: "" }), ...(blend === "add" && { ADDS: "" }) },
    blending: blend === "add" ? T.AdditiveBlending : T.NormalBlending
  })
  const mesh = new T.Mesh(geometryFor(capacity), material)
  mesh.frustumCulled = false
  const row: Particles3D.Billboard = { x: 0, y: 0, z: 0, size: 0, rotation: 0, tint: 0, alpha: 0 }
  const color = new T.Color()
  return {
    mesh,
    update({ map }: BillboardProps, count: number, write: (out: Particles3D.Billboard, index: number) => void) {
      material.uniforms.map!.value = map ?? null
      if (count > capacity) {
        capacity = Math.max(count, 2 * capacity)
        mesh.geometry.dispose()
        mesh.geometry = geometryFor(capacity)
      }
      const geometry = mesh.geometry as T.InstancedBufferGeometry
      const [place, look, size] = Object.keys(parts).map(name => geometry.getAttribute(name) as T.InstancedBufferAttribute)
      for (let i = 0; i < count; i++) {
        write(row, i)
        color.setHex(row.tint)
        place!.setXYZW(i, row.x, row.y, row.z, row.rotation)
        look!.setXYZW(i, color.r, color.g, color.b, row.alpha)
        size!.setX(i, row.size)
      }
      geometry.instanceCount = count
      for (const attribute of [place!, look!, size!]) {
        attribute.clearUpdateRanges()
        attribute.addUpdateRange(0, count * attribute.itemSize)
        attribute.needsUpdate = true
      }
    },
    dispose() {
      mesh.geometry.dispose()
      material.dispose()
    }
  }
}
