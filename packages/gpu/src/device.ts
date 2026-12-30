import * as Deferred from "effect/Deferred"
import * as Effect from "effect/Effect"
import * as RcRef from "effect/RcRef"
import * as Scope from "effect/Scope"
import { Pictures } from "arcadekit/browser"
import type { Blend, Corners } from "./types.js"
import { type Glow, glowOn } from "./glow.js"
import { motions, painted, type Paper, paperOf, premultiplied, scaled, Store } from "./memory.js"
import { Meshes } from "./meshes.js"
import { Squares } from "./quads.js"
import type { Drawing, Making, Plan, ThingDrawing } from "./plan.js"
import { cullOn, type Made } from "./sets.js"
import { type Binds, type Shader, siteOf } from "./wgsl.js"

/** Every shader of a picture, as a device has it. */
export interface Ready {
  readonly drawings: ReadonlyMap<Drawing, Made>
  readonly makings: ReadonlyMap<Making, Made<GPUComputePipeline>>
}
/** A device, with everything on it that the pictures of one `configure` share. */
export interface Card {
  readonly store: Store
  readonly cull: Made<GPUComputePipeline>
  readonly glow: Glow
  readonly squares: Squares
  /** Of a canvas, and as what it takes linear light. */
  readonly format: GPUTextureFormat
  readonly encoded: GPUTextureFormat
  readonly plans: Map<Plan, Ready>
  readonly meshes: (corners: Corners) => Meshes
  /** After each picture, see `Meshes`. */
  readonly rest: (patience?: number) => void
}
export interface Shared {
  readonly typefaces: Pictures.Typefaces
  /** Missing after a loss, until there is another. */
  card: Card | undefined
  /** Why there will be no other. */
  failure: { readonly cause: unknown } | undefined
  next: Deferred.Deferred<Card, unknown>
  /** What every card has to have ready. */
  readonly plans: Set<Plan>
}

// ---- Shaders to pipelines

async function moduleOf(device: GPUDevice, what: string, shader: Shader) {
  device.pushErrorScope("validation")
  const module = device.createShaderModule({ label: what, code: shader.code }), refused = device.popErrorScope()
  const { messages } = await module.getCompilationInfo()
  const found = messages.find(message => message.type === "error")
  if (found) {
    const line = shader.code.split("\n")[found.lineNum - 1]?.trim()
    throw new Error(`${what} has a shader that the browser refuses${siteOf(shader, found.offset)}\n${found.message}\n${line}`)
  }
  const error = await refused
  if (error) throw refusal(what, shader, error.message)
  return module
}
const refusal = (what: string, shader: Shader, says: string) => new Error(`${what} is refused${siteOf(shader, 0)}\n${says}`)

/** Lay out what a shader reads, and have the browser compile it for that. */
async function make<Pipeline>(
  device: GPUDevice, { what, binds }: { readonly what: string; readonly binds: Binds }, last: Shader,
  pipeline: (options: { readonly label: string; readonly layout: GPUPipelineLayout }) => Promise<Pipeline>
): Promise<Made<Pipeline>> {
  device.pushErrorScope("validation")
  const layout = device.createBindGroupLayout({ label: what, entries: binds.entries })
  const whole = device.createPipelineLayout({ label: what, bindGroupLayouts: [layout] })
  const error = await device.popErrorScope()
  if (error) throw refusal(what, last, error.message)
  try {
    return { layout, pipeline: await pipeline({ label: what, layout: whole }) }
  } catch (cause) {
    throw refusal(what, last, cause instanceof Error ? cause.message : String(cause))
  }
}
type Rest = (vertex: GPUShaderModule, fragment: GPUShaderModule | undefined) => Omit<GPURenderPipelineDescriptor, "layout">
async function draw(device: GPUDevice, drawing: Drawing, rest: Rest) {
  const { what, vertex, fragment } = drawing
  const [first, second] = await Promise.all([moduleOf(device, what, vertex), fragment && moduleOf(device, what, fragment)])
  return make(device, drawing, fragment ?? vertex, options => device.createRenderPipelineAsync({ ...options, ...rest(first, second) }))
}
async function rows({ store: { device } }: Card, making: Making) {
  const module = await moduleOf(device, making.what, making.shader)
  return make(device, making, making.shader, options => device.createComputePipelineAsync({ ...options, compute: { module, entryPoint: "main_" } }))
}

const shines: GPUBlendComponent = { srcFactor: "zero", dstFactor: "one" }
const blends: { readonly [K in Blend]: GPUBlendState } = {
  over: premultiplied,
  add: { color: { srcFactor: "one", dstFactor: "one" }, alpha: shines },
  multiply: { color: { srcFactor: "dst", dstFactor: "zero" }, alpha: shines }
}

function thing({ store: { device }, meshes }: Card, drawing: ThingDrawing, paper: Paper) {
  const { thing: { shape, sides, blend, above } } = drawing, { depth, samples } = paperOf(paper)
  if (shape.from === "row" && !device.features.has(needed)) {
    throw new Error(`${drawing.what} has rows with meshes of their own, and this graphics card has no ${JSON.stringify(needed)} for WebGPU`)
  }
  const colors: GPUColorTargetState[] = paper.colors ? [{ format: painted, ...blend && { blend: blends[blend] } }] : []
  if (paper.motion) colors.push({ format: motions, ...blend && (blend === "over" ? { blend: premultiplied } : { writeMask: 0 }) })
  return draw(device, drawing, (vertex, fragment) => ({
    vertex: { module: vertex, entryPoint: "main_", buffers: [meshes(shape.corners).layout] },
    ...fragment && {
      fragment: { module: fragment, entryPoint: "main_", targets: colors }
    },
    primitive: { cullMode: sides === "both" ? "none" : "back" },
    depthStencil: {
      format: depth!, depthCompare: blend ? "greater-equal" : "greater", depthWriteEnabled: !blend,
      // A map of shadows has the true places, or a mark would throw a shadow on the ground that it lies on.
      // A step is as much as the depth changes from one pixel to the next, because the card moves corners by a part of a pixel.
      // `lifts` in `eyes.ts` is the rest of it.
      ...paper.colors && { depthBiasSlopeScale: above }
    },
    multisample: { count: samples }
  }))
}
const paint = ({ store: { device } }: Card, drawing: Drawing) => draw(device, drawing, (vertex, fragment) => ({
  vertex: { module: vertex, entryPoint: "main_" },
  fragment: { module: fragment!, entryPoint: "main_", targets: [{ format: painted }] }
}))

/** Compile everything that a picture can need. */
export async function getReady(card: Card, plan: Plan) {
  const jobs = plan.steps.flatMap(step => {
    switch (step.kind) {
      case "eye":
        return step.layers.flatMap(layer => layer.draws).map(async drawing => [drawing, await thing(card, drawing, step.paper)] as const)
      case "paint":
        return [paint(card, step.draw).then(made => [step.draw, made] as const)]
      case "blur":
        return []
      default: {
        const never: never = step
        throw new TypeError(`Unknown step ${JSON.stringify(never)}`)
      }
    }
  })
  const making = plan.makes.map(async making => [making, await rows(card, making)] as const)
  const [drawings, makings] = await Promise.all([Promise.all(jobs), Promise.all(making)])
  card.plans.set(plan, { drawings: new Map(drawings), makings: new Map(makings) })
}

// ---- Devices

/** What lists, images and shaders may need more of than every card has. */
const limits = [
  "maxBufferSize", "maxStorageBufferBindingSize", "maxStorageBuffersPerShaderStage", "maxTextureDimension2D", "maxTextureArrayLayers",
  "maxSampledTexturesPerShaderStage", "maxSamplersPerShaderStage", "maxInterStageShaderVariables", "maxVertexAttributes",
  "maxVertexBufferArrayStride"
] as const
/** Only rows with meshes of their own need it. They are drawn from one list, where each mesh begins at another row. */
const needed = "indirect-first-instance"

async function open(onError: (error: Error) => void): Promise<Card> {
  const adapter = await navigator.gpu?.requestAdapter({ powerPreference: "high-performance" })
  if (!adapter) throw new Error(navigator.gpu ? "This browser has no graphics card for WebGPU" : "This browser has no WebGPU")
  const device = await adapter.requestDevice({
    requiredFeatures: ([needed, "timestamp-query"] as const).filter(name => adapter.features.has(name)),
    // Not every browser knows all of them.
    requiredLimits: Object.fromEntries(limits.filter(name => name in adapter.limits).map(name => [name, adapter.limits[name]]))
  })
  device.onuncapturederror = event => {
    event.preventDefault()
    onError(new Error(event.error.message, { cause: event.error }))
  }
  const store = new Store(device), format = navigator.gpu.getPreferredCanvasFormat()
  const encoded: GPUTextureFormat = `${format as "rgba8unorm"}-srgb`
  const [cull, glow, squares] = await Promise.all([
    cullOn(device), glowOn(device), Squares.on(store, format), store.copyInto(encoded, premultiplied),
    ...scaled.filter(format => format !== encoded).map(format => store.copyInto(format))
  ])
  const kept = new Map<string, Meshes>()
  return {
    store, cull, glow, squares, format, encoded, plans: new Map(),
    meshes(corners) {
      const key = JSON.stringify(Object.entries(corners))
      let meshes = kept.get(key)
      if (!meshes) kept.set(key, meshes = new Meshes(store, corners))
      return meshes
    },
    rest(patience) { for (const meshes of kept.values()) meshes.rest(patience) }
  }
}

/** The device of one `configure`. It is opened for the first who asks and destroyed when nobody needs it any more. */
export function sharing(onError: (error: Error) => void) {
  const acquire = Effect.gen(function*() {
    const typefaces = yield* Effect.acquireRelease(Effect.sync(Pictures.typefaces), ({ close }) => Effect.sync(close))
    const shared: Shared = { card: undefined, failure: undefined, next: Deferred.makeUnsafe(), plans: new Set(), typefaces }
    const connect = Effect.acquireRelease(
      Effect.tryPromise({ try: () => open(onError), catch: cause => cause }),
      ({ store }) => Effect.sync(() => store.device.destroy())
    )
    function* publish(card: Card) {
      const ready = () => Promise.all([...shared.plans].map(plan => getReady(card, plan)))
      yield* Effect.tryPromise({ try: ready, catch: cause => cause })
      shared.card = card
      void card.store.device.lost.then(() => {
        shared.card = undefined
        shared.next = Deferred.makeUnsafe()
      })
      yield* Deferred.succeed(shared.next, card)
      return card
    }
    let card = yield* publish(yield* connect)
    yield* Effect.forkScoped(Effect.forever(Effect.gen(function*() {
      yield* Effect.promise(() => card.store.device.lost)
      card = yield* publish(yield* connect)
    })).pipe(Effect.catch(cause => {
      shared.failure = { cause }
      return Deferred.fail(shared.next, cause)
    })))
    return shared
  })
  return Effect.runSync(Scope.provide(RcRef.make({ acquire }), Scope.makeUnsafe()))
}
