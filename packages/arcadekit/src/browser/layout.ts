import * as Effect from "effect/Effect"
import type * as Scope from "effect/Scope"
import type { State } from "../internal/nodes.js"
import type { Instance } from "../Composition.js"
import type * as Scene from "../Scene.js"
import type * as Input from "../Input.js"
import { sameScene } from "../internal/settings.js"
import { childState, placement } from "../internal/children.js"
import type { ViewParent, ViewChild, ViewSlot, PrepareView } from "../internal/tree.js"
import type * as Renderer from "./Renderer.js"
import { batch, helper, interpolate, items } from "./drawing.js"
import { lease } from "./viewLease.js"

/** One mount, one surface. Only scene entry owns instances. A placement chooses their presentation. */
export function bind<S extends Scene.Any, I extends S, E, R, P, H, N, F>(
  screen: Renderer.Stage<S, I, E, R, P, H, N, F>, size: () => Renderer.Size
) {
  type D = S["spec"]
  type Profile = Input.Profile<Scene.InputLayout<D>, Scene.Intent<D>>
  // The builder checks each binding before erasing the heterogeneous scene specs.
  type Part = Profile & {
    readonly scene: S
    readonly adapter: { readonly draw: H }
    readonly load?: Effect.Effect<unknown, P, R | Scope.Scope>
  } & (Renderer.Panel<D, H, N> & { readonly tree?: never } | {
    readonly tree: true
    readonly view: (h: Renderer.Helper<D, H>, model: Scene.Model<D>) => Renderer.Content<N | Child>
  })
  type Child = Renderer.Placement<R, P> & { name: string; part: Part; controls?: Profile }
  type Mounted = {
    readonly view: Effect.Success<ReturnType<typeof lease<Part, R, P>>>
    readonly slot: ViewSlot<S>
    readonly ids: number[]
    profile: Profile
  }
  const active = new Map<number, Mounted>()
  const candidates = new WeakMap<ViewParent, Map<string, Child>>()
  let layerId = 0
  const root = screen as unknown as Part

  function profile(part?: Part, controls?: Profile): Profile {
    if (!part) return {}
    if (!controls) return part
    return {
      onPress: { ...part.onPress, ...controls.onPress },
      bindings: { ...part.bindings, ...controls.bindings } as Input.Bindings<Scene.InputLayout<D>>,
      triggers: [...part.triggers ?? [], ...controls.triggers ?? []]
    }
  }

  function isChild(node: N | Child): node is Child {
    return typeof node === "object" && node !== null && placement in node
  }

  function describe(mount: Mounted, frame: Renderer.Frame<D>, bindings: ReadonlyMap<string, ViewChild | Instance<S>>) {
    const children = new Proxy({}, {
      get(_, name) {
        if (typeof name !== "string") return
        const bound = bindings.get(name)
        const place = (part: Part, controls?: Profile) =>
          !bound || bound.status === "sleeping" ? null : { [placement]: true, name, part, controls }
        return Object.assign(place, childState(bound))
      }
    })
    const h = helper(screen.adapter.draw, frame, mount.view.assets, children)
    const nodes = items<N | Child>(mount.view.part!.view(h, frame.model))
    const placements = new Map<string, Child>()
    for (const node of nodes) {
      if (!isChild(node)) continue
      if (node.part.adapter.draw !== screen.adapter.draw) throw new TypeError("A child must use its parent's renderer")
      if (placements.has(node.name)) throw new TypeError("Duplicate child placement " + node.name)
      placements.set(node.name, node)
    }
    return { nodes, placements }
  }

  function still(state: State) {
    const frame = state as Scene.State<D>
    return interpolate<D>(frame, frame, { steps: 0, alpha: 1, dropped: 0, backlog: 0 }, size())
  }

  // A transaction can contain multiple new siblings. Describe the candidate parent once.
  function candidate(parent: ViewParent, name: string) {
    const mount = active.get(parent.id)
    if (!mount?.view.part) return
    let children = candidates.get(parent)
    if (!children) {
      children = describe(mount, still(parent.state), parent.children).placements
      candidates.set(parent, children)
    }
    return children.get(name)
  }

  const prepare: PrepareView<S, P, R> = (slot, parent) => Effect.gen(function*() {
    const { scene, id } = slot
    const name = slot.bound?.name
    const child = parent && candidate(parent, name!)
    const part = parent ? child?.part : root
    if (part && !sameScene(part.scene, scene)) throw new TypeError("Wrong scene for child " + name)
    const view = yield* lease<Part, R, P>(part)
    yield* Effect.addFinalizer(() => Effect.sync(() => { active.delete(id) }))
    active.set(id, { view, slot, ids: [id], profile: profile(part, child?.controls) })
  })

  function* select(mount: Mounted, child?: Child) {
    const before = mount.view.part
    yield* mount.view.select(child?.part)
    if (mount.view.part !== before) mount.ids.splice(0, mount.ids.length, --layerId)
    // A loading replacement must not install its controls over the outgoing view.
    if (mount.view.part === child?.part) mount.profile = profile(child?.part, child?.controls)
  }

  function* paint(scenes: readonly Instance<S>[], batches: Renderer.Batch<N>[], preview: boolean,
    frame: (entry: Instance<S>) => Renderer.Frame<D>) {
    const children = new Map<number, Map<string, Instance<S>>>()
    for (const entry of scenes) {
      if (entry.parentId === undefined) continue
      let siblings = children.get(entry.parentId)
      if (!siblings) children.set(entry.parentId, siblings = new Map())
      siblings.set(entry.childName!, entry)
    }
    const visible = new Set<number>()
    function* visit(entry: Instance<S>, child?: Child): Generator<Effect.Effect<unknown, never, R>, void> {
      const mount = active.get(entry.id)
      if (!mount || entry.status === "sleeping") return
      if (child && !sameScene(child.part.scene, entry.scene)) throw new TypeError("Wrong scene for child " + child.name)
      visible.add(entry.id)
      if (!preview && child) yield* select(mount, child)
      const part = mount.view.part
      if (!part) return
      if (!part.tree) {
        // A leaf cannot produce placements. Send its native array directly to the device.
        const leaf = batch(mount.ids[0]!, part, screen.adapter.draw, frame(entry), mount.view.assets)
        if (leaf.nodes.length) batches.push(leaf)
        return
      }
      const bindings = children.get(entry.id) ?? new Map<string, Instance<S>>()
      // During a staged change, the old model still describes the installed children.
      const prior = !preview && mount.slot.selection
      const { nodes } = describe(mount, prior ? still(prior) : frame(entry), bindings)
      let index = 0
      let group: N[] | undefined
      for (const node of nodes) {
        if (isChild(node)) {
          group = undefined
          const bound = bindings.get(node.name)
          if (bound) yield* visit(bound, node)
        } else {
          if (!group) {
            group = []
            // Scene IDs are positive. Negative IDs isolate extra runs of parent nodes.
            const id = mount.ids[index] ??= --layerId
            index++
            batches.push({ id, nodes: group })
          }
          group.push(node)
        }
      }
    }
    yield* visit(scenes[0]!)
    // Omission releases presentation resources only. Sleeping instances keep their leases.
    if (!preview) for (const entry of scenes) {
      if (entry.status === "sleeping" || visible.has(entry.id)) continue
      const mounted = active.get(entry.id)
      if (mounted) yield* select(mounted)
    }
  }
  return { prepare, paint, profile: (id: number) => active.get(id)?.profile ?? {} }
}
