import { Effect } from "effect"
import * as V from "vgpu"
import type { Compute, Draw, DrawOptions, ShaderSource, StorageBuffer, Target } from "vgpu"
import { Vgpu } from "@arcadekit/vgpu"
import { Art, Sprint } from "./fixtures/assets/assets.ts"

declare const shader: ShaderSource
declare const options: DrawOptions
Vgpu.node(Sprint, { size: [320, 180], assets: { car: Art.car } }, Effect.fnUntraced(function*(h, sprint) {
  // @ts-expect-error vgpu requires a prepared shader module
  h.effect("shader", "raw wgsl")
  // @ts-expect-error draw into the host's target
  h.draw("mesh", options, {}, { target: null })
  // @ts-expect-error a ref must be acquired before drawing
  h.sprite("car", Art.car, { x: 8, y: 8 })
  // @ts-expect-error only the declared images are available
  void h.assets.missing
  return [
    h.effect("sky", shader, { tick: h.tick }),
    h.draw("terrain", options, { scroll: yield* sprint.x }, { instances: 3 }),
    h.batch("cars", h.assets.car, 50, (out, i) => { out.x = h.lerp(it => it.x) + i })
  ]
}))
// @ts-expect-error manifests contain asset references
Vgpu.node(Sprint, { size: [320, 180], assets: { Race: Art } }, () => [])

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false
const same = <A, B>(..._: Equal<A, B> extends true ? [] : [never]) => {}

// vgpu's types do not say that a buffer and a target can be destroyed. They still need no `release`.
const points = Vgpu.resource(gpu => V.storage(gpu, 4096))
const image = Vgpu.resource(gpu => V.target(gpu, { size: [256, 256], depth: true }))
const step = Vgpu.resource((gpu, use) => {
  const buffer = use(points)
  same<typeof buffer, StorageBuffer>()
  return V.compute(gpu, shader, { set: { points: buffer } })
})
const mesh = Vgpu.resource((gpu, use) => V.draw(gpu, { ...options, set: { points: use(points) } }))
const texture = Vgpu.resource(gpu =>
  V.texture(gpu, { kind: "2d", size: [4, 4], format: "rgba8unorm", usage: ["texture_binding"] }))
same<typeof texture, Vgpu.Resource<V.Texture>>()
const history = Vgpu.resource(
  gpu => ({ newest: V.target(gpu, { size: [4, 4] }), fade: 1 }),
  value => { same<typeof value, { newest: Target; fade: number }>() }
)

// @ts-expect-error an object with parts has to say how it is released
Vgpu.resource(gpu => ({ newest: V.target(gpu, { size: [4, 4] }) }))
// @ts-expect-error nothing releases a sampler
Vgpu.resource(gpu => V.sampler(gpu))
Vgpu.resource(gpu => V.sampler(gpu), () => {})

/** A game can name what the callback receives, and pass its parts on. */
const passes = ({ frame, use, gpu, surface }: Vgpu.FrameContext, wind: number) => {
  same<typeof gpu, V.Gpu>()
  same<typeof surface, V.Surface>()
  same<ReturnType<typeof use<Compute>>, Compute>()
  use(step).set({ wind })
  frame.computePass(pass => pass.dispatch(use(step), 64))
  frame.pass(use(image), use(mesh))
}
const drawing = (use: Vgpu.Use): Draw => use(mesh)
void drawing

Vgpu.node(Sprint, { size: [320, 180] }, Effect.fnUntraced(function*(h, sprint) {
  // @ts-expect-error `use` takes a resource, not its value
  h.frame("value", ({ use }) => use(options))
  // @ts-expect-error bindings are named
  h.effect("show", shader, use => use(history).fade)
  const x = yield* sprint.x
  return [
    h.frame("trail", context => passes(context, x)),
    h.effect("show", shader, { image }),
    h.effect("newest", shader, use => {
      const { newest, fade } = use(history)
      same<typeof newest, Target>()
      same<typeof fade, number>()
      return { image: newest, fade, points }
    }, "premultiplied"),
    h.draw("mesh", options, use => ({ points: use(points) }), { instances: 3 }),
    h.draw("again", options, { points })
  ]
}))
