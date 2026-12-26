/** What a surface shows of the plane and of a space, and who draws it. */
import { describe, expect, it } from "@effect/vitest"
import { Effect, Layer } from "effect"
import { Node, Node3D } from "arcadekit"
import { Browser, Canvas, Draw2D, type Renderer } from "arcadekit/browser"
import { Story } from "arcadekit/testing"
import { Draw3D, Three } from "@arcadekit/three"
import { Gpu } from "@arcadekit/gpu"

type Shape = { readonly _tag: string; readonly key: string; readonly children?: readonly Shape[]; readonly nodes?: readonly Shape[] }
const size = [100, 100] as const
const dot = (name: string) => Draw2D.Circle.add(name, { x: 0, y: 0, radius: 1, fill: "red" })
/** The tags of what is drawn, with what is inside a group or a layer after it. */
const tree = (shapes: readonly Shape[]): readonly unknown[] =>
  shapes.map(({ _tag, children = [] }) => children.length > 0 ? [_tag, tree(children)] : _tag)
const drawn = (make: Effect.Effect<any, never, any>, layer: Layer.Layer<any>) => {
  class Page extends Node.Service<Page>()("Page", { make: () => make }) {}
  const view = Browser.surface(Page, { size })
  return Effect.gen(function*() {
    const story = yield* Story.run(view)
    yield* story.tick()
    return story.paint(view) as readonly Shape[]
  }).pipe(Effect.provide(layer), Effect.scoped) as Effect.Effect<readonly Shape[]>
}
const part = (make: Effect.Effect<any, never, any>) => (class Part extends Node.Service<Part>()("Part", { make: () => make }) {}).add("Part")
const both = Layer.merge(Three.layer, Canvas.layer)

describe("a surface", () => {
  it.effect("draws the plane over what is in space, whichever was said first", () => Effect.gen(function*() {
    const made = yield* drawn(Effect.gen(function*() {
      yield* dot("Score")
      yield* Draw3D.Box.add("Box", {})
    }), both)
    expect(tree(made)).toEqual(["Box", "Circle"])
  }))

  it.effect("does not move the plane with what stands in space, nor its layers with the layers of a space", () => Effect.gen(function*() {
    const plain = yield* drawn(dot("Score"), both)
    const carried = yield* drawn(part(Effect.andThen(Node3D.place({ x: 5, y: 5, z: 5 }), dot("Score"))), both)
    expect(tree(carried)).toEqual(tree(plain))
    // The weapon in the hand is a picture of its own, and the score below its node is no part of that.
    const weapon = yield* drawn(part(Effect.gen(function*() {
      yield* Draw3D.layer
      yield* Draw3D.Box.add("Weapon", {})
      yield* dot("Ammunition")
    })), both)
    expect(tree(weapon)).toEqual([["Layer", ["Box"]], "Circle"])
    // The other way round the world stays a world.
    const hud = yield* drawn(part(Effect.gen(function*() {
      yield* Draw2D.layer
      yield* dot("Score")
      yield* Draw3D.Box.add("Box", {})
    })), both)
    expect(tree(hud)).toEqual(["Box", ["Group", ["Circle"]]])
  }))

  it.effect("needs no renderer while nothing is drawn", () => Effect.gen(function*() {
    expect(yield* drawn(Effect.void, Layer.empty as Layer.Layer<any>)).toEqual([])
  }))

  it.effect("says so when two renderers draw the plane", () => Effect.gen(function*() {
    const elsewhere = Layer.effect(Draw2D.Renderer2D, Effect.map(Draw2D.Renderer2D, one => ({ ...one, stage: { ...one.stage } })))
    const exit = yield* Effect.exit(drawn(Effect.andThen(dot("Dot"), part(Canvas.paint(() => null))), Layer.merge(Canvas.layer, Layer.provide(elsewhere, Canvas.layer))))
    expect(String(exit)).toMatch(/"Circle" is drawn by .*Renderer2D and "Part" is drawn by .*Canvas2D, and one picture has one renderer/)
  }))

  it.effect("says so when the plane would hide the space behind it", () => Effect.gen(function*() {
    const flat = Effect.andThen(dot("Dot"), Draw3D.Box.add("Box", {}))
    const exit = yield* Effect.exit(drawn(flat, Layer.merge(Gpu.layer, Three.layer)))
    expect(String(exit)).toContain("would hide what is drawn in space")
    // Alone it hides nothing.
    expect(yield* drawn(dot("Dot"), Gpu.layer)).toHaveLength(1)
  }))

  it.effect("gives one renderer for both a single list, with names that are never the same", () => Effect.gen(function*() {
    const keys: string[] = []
    const heard = <S extends Renderer.Stage<any, any>>(stage: S): S => ({
      ...stage,
      place: (key: string, ...rest: [any, any]) => { keys.push(`${key} placed`); return stage.place(key, ...rest) },
      layer: (key: string, nodes: any) => { keys.push(key); return stage.layer(key, nodes) }
    })
    const open: any = () => Effect.never
    const one = Layer.provide(Layer.merge(
      Layer.effect(Draw2D.Renderer2D, Effect.map(Draw2D.Renderer2D, one => ({ ...one, open, stage: heard(one.stage) }))),
      Layer.effect(Draw3D.Renderer3D, Effect.map(Draw3D.Renderer3D, one => ({ ...one, open, stage: heard(one.stage) })))
    ), both)
    const made = yield* drawn(part(Effect.gen(function*() {
      yield* Draw3D.layer
      yield* Draw2D.layer
      yield* Draw3D.Box.add("Box", {})
      yield* dot("Dot")
    })), one)
    expect(made).toHaveLength(2)
    expect(new Set(keys).size).toBe(keys.length)
  }))
})

it("refuses a size or a fade that cannot be", () => {
  class Page extends Node.Service<Page>()("Page", { make: () => Effect.void }) {}
  expect(() => Browser.surface(Page, { size: [0, 10] })).toThrow("Invalid surface size")
  expect(() => Browser.surface(Page, { size: "fill", crossfadeMs: -1 })).toThrow("nonnegative crossfade")
})
