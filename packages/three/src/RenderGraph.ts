import * as T from "three"

interface Size {
  /** Fraction of drawing buffer dimensions for this intermediate target. */
  readonly scale?: number
  readonly hdr?: boolean
}
export type Pass<K extends string = string> =
  | (Size & { readonly kind: "scene" })
  | (Size & {
    readonly kind: "shader"
    /** Sampler uniform name to predecessor pass. */
    readonly inputs: Readonly<Record<string, K>>
    /** GLSL defining vec4 shade(vec2 uv). Built-ins include time in seconds and resolution in pixels. */
    readonly fragment: string
  })
export interface Plan {
  readonly order: readonly string[]
  readonly output: string
  readonly passes: Readonly<Record<string, Pass>>
}

export function define<const P extends Record<string, Pass>>(
  passes: P & Record<keyof P, Pass<keyof P & string>>, output: NoInfer<keyof P & string>
): Plan {
  const frozen: Record<string, Pass> = Object.create(null)
  const active = new Set<string>()
  const order: string[] = []
  function visit(id: string) {
    if (frozen[id]) return
    if (active.has(id)) throw new TypeError("Cyclic render pass " + id)
    if (!Object.hasOwn(passes, id) || !id.trim()) throw new TypeError("Unknown render pass " + id)
    const pass: Pass = passes[id]!
    const scale = pass.scale ?? 1
    if (!(scale > 0 && Number.isFinite(scale)) || id === output && (scale !== 1 || pass.hdr)) {
      throw new RangeError("Invalid render target settings for " + id)
    }
    active.add(id)
    if (pass.kind === "shader") {
      for (const [name, dependency] of Object.entries(pass.inputs)) {
        if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(name) || ["time", "resolution", "vUv", "__proto__"].includes(name)) {
          throw new TypeError("Invalid sampler " + name)
        }
        visit(dependency)
      }
      frozen[id] = Object.freeze({ ...pass, inputs: Object.freeze({ ...pass.inputs }) })
    } else frozen[id] = Object.freeze({ ...pass })
    active.delete(id)
    order.push(id)
  }
  visit(output)
  if (order.length !== Object.keys(passes).length) throw new TypeError("Unreachable render pass")
  return Object.freeze({ order: Object.freeze(order), output, passes: Object.freeze(frozen) })
}

/** One instance per WebGL context. The Three adapter owns it when configured with a plan. */
export function open(plan: Plan) {
  const targets = new Map<string, T.WebGLRenderTarget>()
  const materials = new Map<string, T.ShaderMaterial>()
  const quad = new T.PlaneGeometry(2, 2)
  const camera = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1)
  const screen = new T.Scene()
  const size = new T.Vector2()
  let disposed = false
  function dispose() {
    if (disposed) return
    disposed = true
    quad.dispose()
    targets.forEach(t => t.dispose())
    materials.forEach(m => m.dispose())
    screen.clear()
  }
  try {
    for (const id of plan.order) {
      const pass = plan.passes[id]!
      if (id !== plan.output) {
        const target = new T.WebGLRenderTarget(1, 1, {
          depthBuffer: pass.kind === "scene", type: pass.hdr ? T.HalfFloatType : T.UnsignedByteType
        })
        target.texture.name = id
        targets.set(id, target)
      }
      if (pass.kind === "shader") {
        const uniforms: Record<string, T.IUniform> = { time: { value: 0 }, resolution: { value: new T.Vector2() } }
        const samplers = []
        for (const [name, input] of Object.entries(pass.inputs)) {
          samplers.push("uniform sampler2D " + name + ";")
          uniforms[name] = { value: targets.get(input)!.texture }
        }
        const material = new T.ShaderMaterial({
          uniforms, depthTest: false, depthWrite: false,
          vertexShader: "varying vec2 vUv; void main(){vUv=uv;gl_Position=vec4(position.xy,0.,1.);}",
          fragmentShader: `varying vec2 vUv;
uniform float time;
uniform vec2 resolution;
${samplers.join("\n")}
${pass.fragment}
void main() {
  gl_FragColor = shade(vUv);
  #include <colorspace_fragment>
}`
        })
        materials.set(id, material)
      }
    }
  } catch (cause) { dispose(); throw cause }
  const mesh = new T.Mesh(quad, Array.from(materials.values())[0] ?? [])
  mesh.frustumCulled = false
  screen.add(mesh)
  function render(renderer: T.WebGLRenderer, scene: () => void, seconds: number) {
    if (disposed) throw new Error("Render graph disposed")
    const original = renderer.getRenderTarget()
    const auto = renderer.autoClear
    if (original) size.set(original.width, original.height)
    else renderer.getDrawingBufferSize(size)
    renderer.autoClear = false
    try {
      for (const id of plan.order) {
        const scale = plan.passes[id]!.scale ?? 1
        const target = targets.get(id)
        const w = Math.max(1, Math.round(size.x * scale)), h = Math.max(1, Math.round(size.y * scale))
        target?.setSize(w, h)
        renderer.setRenderTarget(target ?? original)
        renderer.clear()
        const material = materials.get(id)
        if (material) {
          material.uniforms["resolution"]!.value.set(w, h)
          material.uniforms["time"]!.value = seconds
          mesh.material = material
          renderer.render(screen, camera)
        } else scene()
      }
    } finally {
      renderer.autoClear = auto
      renderer.setRenderTarget(original)
    }
  }
  return { render, dispose, target: (id: string) => targets.get(id) }
}
