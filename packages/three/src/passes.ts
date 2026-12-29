import * as T from "three"
import type { Color, Frame, Panel, Scope, Uniform, Value } from "./RenderGraph.js"

export const image = Symbol("RenderGraph.image")
interface Size {
  readonly scale: number
  readonly hdr: boolean
}
export interface Source<S extends Scope> extends Size {
  readonly scope: S
  readonly samples: number
}
export interface Pass extends Size {
  readonly uniforms: Readonly<Record<string, Uniform<Scope> | Uniform<"panel">>>
  readonly fragment: string
}

// References point only to previously created, frozen nodes. Shared branches visit each pass once.
export function plan(output: Color) {
  const { source, pass } = output[image]
  if (!pass || pass.scale !== 1 || pass.hdr) throw new TypeError("Expected a full-size output shader")
  const order = new Set<Pass>()
  let depth = false
  function visit(node: Pass) {
    if (order.has(node)) return
    for (const value of Object.values(node.uniforms)) {
      if (typeof value !== "object" || !(image in value)) continue
      if (value.channel === "depth") depth = true
      else {
        const prior = value[image].pass
        if (prior) visit(prior)
      }
    }
    order.add(node)
  }
  visit(pass)
  const matches = (panel?: Panel) => panel?.color[image].source === source
  return { source, depth, order, output: pass, matches }
}

type Plan = ReturnType<typeof plan>
type View = Pick<Frame<"panel">, "camera" | "scene">

function target(size: Size, scene: boolean, depth = false) {
  return new T.WebGLRenderTarget(1, 1, {
    depthBuffer: scene, resolveDepthBuffer: depth, type: size.hdr ? T.HalfFloatType : T.UnsignedByteType,
    ...(depth && { depthTexture: new T.DepthTexture(1, 1, T.UnsignedIntType) })
  })
}

/**
 * The least count from the wanted one on that this card has for the color and the depth alike, or else the most. Three only
 * knows MAX_SAMPLES. A card may have fewer for half-float color, or none, and it makes no image of two counts. The picture
 * would be black.
 */
function samplesOn(renderer: T.WebGLRenderer, { samples, hdr }: Source<Scope>) {
  if (samples === 1) return 0
  const gl = renderer.getContext() as WebGL2RenderingContext
  // From the most to the least. A lost context has no answer.
  const counts = (format: number): number[] =>
    Array.from(gl.getInternalformatParameter(gl.RENDERBUFFER, format, gl.SAMPLES) as Int32Array | null ?? [])
  const depths = counts(gl.DEPTH_COMPONENT24)
  const both = counts(hdr ? gl.RGBA16F : gl.RGBA8).filter(count => depths.includes(count))
  return both.findLast(count => count >= samples) ?? both[0] ?? 0
}

function resize(t: T.WebGLRenderTarget, size: T.Vector2, scale: number) {
  t.setSize(Math.max(1, Math.round(size.x * scale)), Math.max(1, Math.round(size.y * scale)))
}

function typeOf(value: Value) {
  if (typeof value === "number") return "float"
  if (value instanceof T.Matrix4) return "mat4"
  if (Array.isArray(value) && value.length >= 2 && value.length <= 4 && value.every(n => typeof n === "number")) {
    return "vec" + value.length
  }
  throw new TypeError("Expected a numeric render uniform")
}

function material(uniforms: Record<string, T.IUniform>, fragment: string, composite: boolean) {
  const declarations = Object.entries(uniforms).map(([name, slot]) =>
    "uniform " + (slot.value instanceof T.Texture ? "sampler2D" : typeOf(slot.value)) + " " + name + ";")
  // Transparent draws into the panel target accumulate premultiplied color.
  // Convert back to straight alpha before output color conversion and normal blending.
  return new T.ShaderMaterial({
    uniforms, transparent: composite, depthTest: false, depthWrite: false,
    vertexShader: "varying vec2 vUv; void main(){vUv=uv;gl_Position=vec4(position.xy,0.,1.);}",
    fragmentShader: `varying vec2 vUv;
${declarations.join("\n")}
${fragment}
void main() {
  gl_FragColor = shade(vUv);
  ${composite ? "if (gl_FragColor.a > 0.) gl_FragColor.rgb /= gl_FragColor.a;" : ""}
  #include <colorspace_fragment>
}`
  })
}

// Bind samplers and constants once. Only frame-dependent uniforms need to run on each draw.
function bind(pass: Pass, input: T.WebGLRenderTarget, targets: Map<Pass, T.WebGLRenderTarget>, composite: boolean) {
  const resolution = [0, 0]
  const time = { value: 0 }
  const uniforms: Record<string, T.IUniform> = { time, resolution: { value: resolution } }
  const update: ((frame: Frame<Scope>) => void)[] = []
  let shader: T.ShaderMaterial | undefined
  for (const [name, value] of Object.entries(pass.uniforms)) {
    if (typeof value === "function") {
      const slot: T.IUniform<Value | undefined> = { value: undefined }
      uniforms[name] = slot
      // The single source check guarantees a panel callback only receives its own panel frame.
      const read = value as (frame: Frame<Scope>) => Value
      let type: string | undefined
      update.push(frame => {
        const next = read(frame)
        const nextType = typeOf(next)
        if (type && type !== nextType) throw new TypeError("Changed uniform type for " + name)
        slot.value = next
        type = nextType
      })
    } else if (typeof value === "object" && image in value) {
      if (value.channel === "depth") uniforms[name] = { value: input.depthTexture }
      else {
        const prior = value[image].pass
        uniforms[name] = { value: (prior ? targets.get(prior)! : input).texture }
      }
    } else uniforms[name] = { value }
  }
  return {
    prepare(frame: Frame<Scope>, width: number, height: number) {
      time.value = frame.time
      resolution[0] = width
      resolution[1] = height
      for (const write of update) write(frame)
      return shader ??= material(uniforms, pass.fragment, composite)
    },
    dispose() { shader?.dispose() }
  }
}

/** One instance for the surface or for each matching retained panel. */
export function open(graph: Plan) {
  const local = graph.source.scope === "panel"
  const input = target(graph.source, true, graph.depth)
  const targets = new Map<Pass, T.WebGLRenderTarget>()
  const steps = Array.from(graph.order, pass => {
    const destination = pass === graph.output ? undefined : target(pass, false)
    if (destination) targets.set(pass, destination)
    return { destination, scale: pass.scale, ...bind(pass, input, targets, local && !destination) }
  })
  const quad = new T.PlaneGeometry(2, 2)
  const mesh = new T.Mesh<T.PlaneGeometry, T.ShaderMaterial | T.ShaderMaterial[]>(quad, [])
  mesh.frustumCulled = false
  const screen = new T.Scene()
  screen.add(mesh)
  const nothing = new T.Scene()
  const camera = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1)
  const size = new T.Vector2()
  const color = new T.Color()
  const viewport = new T.Vector4(), scissor = new T.Vector4()
  let samples: number | undefined

  /** A function says whether it has drawn anything. */
  function render(renderer: T.WebGLRenderer, seconds: number, view: View | (() => boolean)) {
    const original = renderer.getRenderTarget()
    const face = renderer.getActiveCubeFace(), mip = renderer.getActiveMipmapLevel()
    const auto = renderer.autoClear, alpha = renderer.getClearAlpha(), test = renderer.getScissorTest()
    renderer.getClearColor(color)
    renderer.getViewport(viewport)
    renderer.getScissor(scissor)
    if (original) size.set(original.width, original.height)
    else renderer.getDrawingBufferSize(size)
    const frame = { renderer, time: seconds, target: input }
    const context = typeof view === "function" ? frame : { ...frame, camera: view.camera, scene: view.scene }
    try {
      renderer.autoClear = false
      input.samples = samples ??= samplesOn(renderer, graph.source)
      resize(input, size, graph.source.scale)
      renderer.setRenderTarget(input)
      // Three converts the clear color for the currently bound target. Clear panels to
      // transparent black so their output blends over earlier placements.
      if (local) renderer.setClearColor(0, 0)
      else renderer.setClearColor(color, alpha)
      renderer.clear()
      if (typeof view === "function") {
        // Three copies the samples into the image at the end of each `render`. Without one, the last picture would stay.
        if (!view()) renderer.render(nothing, camera)
      } else renderer.render(view.scene, view.camera)
      for (const step of steps) {
        const dst = step.destination
        if (dst) {
          resize(dst, size, step.scale)
          renderer.setRenderTarget(dst)
        } else renderer.setRenderTarget(original, face, mip)
        if (dst || !local) renderer.clear()
        mesh.material = step.prepare(context, dst?.width ?? size.x, dst?.height ?? size.y)
        renderer.render(screen, camera)
      }
    } finally {
      renderer.autoClear = auto
      renderer.setViewport(viewport)
      renderer.setScissor(scissor)
      renderer.setScissorTest(test)
      renderer.setRenderTarget(original, face, mip)
      renderer.setClearColor(color, alpha)
    }
  }

  function dispose() {
    input.dispose()
    for (const step of steps) {
      step.destination?.dispose()
      step.dispose()
    }
    quad.dispose()
    screen.clear()
  }
  return { render, dispose }
}
