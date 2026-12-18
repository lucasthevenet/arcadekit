import * as Effect from "effect/Effect"
import { Composition, type Instance } from "../Composition.js"
import type * as Scene from "../Scene.js"
import type * as Input from "../Input.js"
import { sameScene } from "../internal/settings.js"
import type * as Renderer from "./Renderer.js"
import { batch } from "./drawing.js"

/** Resolve a binding under its actual parent. Two slots can show the same logic differently. */
export function bind<S extends Scene.Any, I extends S, E, R, P, H, N, F>(
  screen: Renderer.Stage<S, I, E, R, P, H, N, F>
) {
  type D = S["spec"]
  type Profile = Input.Profile<Scene.InputLayout<D>, Scene.Intent<D>>
  type Panel = Renderer.Panel<D, H, N>
  type Part = Profile & {
    readonly view: Panel["view"]
    readonly scene: S
    readonly layers?: readonly (
      | { readonly _tag: "Child"; readonly name: string; readonly child: Part; readonly controls?: Profile }
      | { readonly _tag: "Draw"; readonly view: Panel["view"] }
    )[]
    readonly load?: Effect.Effect<unknown, P, R>
  }
  type Plan = {
    readonly part: Part
    readonly profile: Profile
    readonly children: ReadonlyMap<string, Plan>
  }
  const plans: Plan[] = []
  function compile(part: Part, controls?: Profile): Plan {
    const children = new Map<string, Plan>()
    const profile = controls ? {
      ...part, ...controls,
      onPress: { ...part.onPress, ...controls.onPress },
      bindings: { ...part.bindings, ...controls.bindings } as Input.Bindings<Scene.InputLayout<D>>,
      triggers: [...part.triggers ?? [], ...controls.triggers ?? []]
    } : { ...part }
    const plan = { part, profile, children }
    plans.push(plan)
    for (const layer of part.layers ?? []) {
      if (layer._tag === "Child") children.set(layer.name, compile(layer.child, layer.controls))
    }
    return plan
  }
  // The builder checks each individual binding before erasing heterogeneous specs.
  const root = compile(screen as unknown as Part)
  const active = new Map<number, { plan: Plan; assets: unknown; ids: number[] }>()
  let layerId = 0
  const prepare = (scene: S, id: number, parentId?: number, name?: string) => Effect.gen(function*() {
    const plan = parentId === undefined ? root : active.get(parentId)?.plan.children.get(name!)
    if (!plan) return // A logic-only subtree can run without presentation.
    if (!sameScene(plan.part.scene, scene)) throw new TypeError("Wrong scene for child " + name)
    const assets = plan.part.load ? yield* plan.part.load : undefined
    // Retained renderers key an independent batch for each parent drawing layer.
    // Scene IDs are positive, so extra layers can safely use negative IDs.
    const ids = plan.part.layers?.filter(layer => layer._tag === "Draw").map((_, i) => i ? --layerId : id) ?? []
    yield* Effect.addFinalizer(() => Effect.sync(() => { active.delete(id) }))
    active.set(id, { plan, assets, ids })
  })
  const scene = screen.scene
  const game = new Composition<S, I, E, R, P>(
    { name: scene.spec.name, version: scene.spec.version ?? 1, initial: scene }, [], [], prepare
  )
  const unbound = new Map<S, Profile>()
  function profile(scene: S, id?: number): Profile {
    const plan = id === undefined
      ? plans.find(p => sameScene(p.part.scene, scene))
      : active.get(id)?.plan
    if (plan) return plan.profile
    if (!unbound.has(scene)) unbound.set(scene, {})
    return unbound.get(scene)!
  }

  function paint(scenes: readonly Instance<S>[], batches: Renderer.Batch<N>[], frame: (entry: Instance<S>) => Renderer.Frame<D>) {
    function visit(entry: Instance<S>) {
      const mounted = active.get(entry.id)
      if (!mounted || entry.status === "sleeping") return
      const { plan: { part }, assets, ids } = mounted
      if (!part.layers) {
        batches.push(batch(entry.id, part, screen.adapter.draw, frame(entry), assets))
        return
      }
      let index = 0
      for (const layer of part.layers) {
        if (layer._tag === "Draw") batches.push(batch(ids[index++]!, layer, screen.adapter.draw, frame(entry), assets))
        else {
          const child = scenes.find(s => s.parentId === entry.id && s.childName === layer.name)
          if (child) visit(child)
        }
      }
    }
    visit(scenes[0]!)
  }
  return { game, paint, profile }
}
