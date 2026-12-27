/** Throwaway. Shape 1 on the real node tree, with a device that only writes down what it is told. */
import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as Node from "../Node.js"
import * as Node2D from "../Node2D.js"
import * as Node3D from "../Node3D.js"
import { type Live, Making, type Space } from "../internal/node/tree.js"
import { followedBy } from "../internal/page/follow.js"
import { layerOf, standing } from "../internal/page/standing.js"
import { asking } from "../internal/page/scene.js"

type Bound<A> = A | Node.Reading<A>
export interface Heard { readonly gain: number; readonly pan: number }
export type Told = { readonly tick: number; readonly node: string } & (
  | { readonly _tag: "Start"; readonly group: number; readonly offset: number } & Heard | { readonly _tag: "Set" } & Heard | { readonly _tag: "Stop" })
export class Device extends Context.Service<Device, {
  readonly tell: (told: Told) => void
  /** Ticks until a clip is there. */
  readonly late: (clip: string) => number
  readonly holds: Map<string, Map<object, number>>
  group: number
}>()("spike/Device") {}
export const device = (told: Told[], late: Record<string, number> = {}) => Layer.sync(Device)(() =>
  ({ tell: one => void told.push(one), late: clip => late[clip] ?? 0, holds: new Map(), group: 0 }))

const ears = new WeakSet<Live>()
export const listen = Effect.map(Making, node => void ears.add(node))

const nameOf = (node: Live): string => node.parent?.parent ? `${nameOf(node.parent)}/${node.name}` : node.name
/** The first node of a picture that hears: one that says so, or else the camera. */
function hearer(space: Space<any>, node: Live): Live | undefined {
  let top = node
  while (top.parent && !layerOf(space, top)) top = top.parent
  let camera: Live | undefined
  const visit = (at: Live): Live | undefined => {
    if (at.freed) return undefined
    if (ears.has(at)) return at
    camera ??= at.drawings.some(one => one._tag === "Camera" && one.by.renderer.stage.space === space) ? at : undefined
    for (const child of at.children) if (!layerOf(space, child)) { const found = visit(child); if (found) return found }
    return undefined
  }
  return visit(top) ?? camera
}
function spaceOf(node: Live): Space<any> {
  for (let at: Live | undefined = node; at; at = at.parent) {
    if (at.place) return at.place.space
    const followed = followedBy(at)
    for (const space of [Node2D.space, Node3D.space] as Space<any>[]) if (followed?.placed(space)) return space
  }
  // Without a place of its own it is in the kind of picture that has an ear.
  const heard = ([Node2D.space, Node3D.space] as Space<any>[]).filter(space => hearer(space, node))
  if (heard.length === 2) throw new Error("A sound with a reach in a picture with two kinds of place needs a place of its own")
  return heard[0] ?? Node2D.space
}
/** How loud and from which side, by the one rule for a plane and a space. */
export function placed(node: Live, reach: number, at?: { readonly x: number; readonly y: number; readonly z?: number }): Heard {
  const space = spaceOf(node), here = standing(space, node, 1), ear = hearer(space, node)
  if (!here) return { gain: 0, pan: 0 }
  const from = at ? space.compose(here, space === Node2D.space ? { ...at, angle: 0 } : { z: 0, ...at, rotation: Node3D.space.identity.rotation }) : here
  const at0 = ear ? standing(space, ear, 1) ?? space.identity : space.identity
  let { x, y, z = 0 } = space.relative(at0, from)
  const far = Math.hypot(x, y, z), aim = ear && aimOf(space, ear)
  // The side of a camera that aims at a point: along forward × up.
  if (aim) {
    const eye = at0 as unknown as Point, [fx, fz] = [aim[0] - eye.x, aim[2] - eye.z], long = Math.hypot(fx, fz) || 1
    x = ((from as unknown as Point).x - eye.x) * -fz / long + ((from as unknown as Point).z - eye.z) * fx / long
  }
  // Beside the ear the side comes in gradually, and the far ear is never silent.
  return { gain: Math.max(0, 1 - far / reach), pan: space === Node2D.space ? Math.max(-1, Math.min(1, x / reach)) : 0.7 * x / Math.max(far, reach / 10) }
}
interface Point { readonly x: number; readonly z: number }
function aimOf(space: Space<any>, ear: Live): readonly [number, number, number] | undefined {
  if (space === Node2D.space || ears.has(ear)) return undefined
  for (const one of ear.drawings) if (one._tag === "Camera" && one.by.renderer.stage.space === space)
    return asking(ear.tree, { alpha: 1, size: [0, 0] } as never)<{ readonly lookAt?: readonly [number, number, number] }>(ear, one.look).lookAt
  return undefined
}
const value = <A>(bound: Bound<A>): Effect.Effect<A> => (Effect.isEffect(bound) ? bound : Effect.succeed(bound)) as Effect.Effect<A>

export interface Props { readonly clip: string; readonly bus?: string; readonly gain?: Bound<number>; readonly reach?: number }
export class Sound extends Node.Service<Sound>()("Sound", {
  make: ({ clip, gain = 1, reach }: Props) => Effect.gen(function*() {
    const to = yield* Device, node = yield* Making, { tree } = node, from = tree.tick
    return {
      play: (options: { readonly at?: { readonly x: number; readonly y: number } } = {}) => Effect.gen(function*() {
        if (tree.tick < from + to.late(clip)) return
        const own = yield* value(gain), heard = reach === undefined ? { gain: 1, pan: 0 } : placed(node, reach, options.at)
        to.tell({ _tag: "Start", tick: tree.tick, node: nameOf(node), group: ++to.group, offset: 0, gain: own * heard.gain, pan: heard.pan })
      })
    }
  })
}) {}
export class Layers extends Node.Service<Layers>()("Layers", {
  make: ({ layers, bus = "", playing = true, reach }: Omit<Props, "clip" | "gain"> & {
    readonly layers: Readonly<Record<string, { readonly clip: string; readonly gain?: Bound<number> }>>; readonly playing?: Bound<boolean>
  }) => Effect.gen(function*() {
    const to = yield* Device, node = yield* Making, { tree } = node, from = tree.tick, on = new Map<string, Heard>()
    /** How far it has played, in ticks. It stands still while it does not play. */
    let played = 0
    const all = Object.entries(layers), name = nameOf(node)
    const stop = () => { for (const [key] of on) to.tell({ _tag: "Stop", tick: tree.tick, node: `${name}/${key}` }); on.clear() }
    node.processes.push(Effect.gen(function*() {
      if (!(yield* value(playing))) return stop()
      const ready = all.filter(([, { clip }]) => tree.tick >= from + to.late(clip)), group = on.size === ready.length ? 0 : ++to.group
      if (ready.length === 0) return
      const held = Math.min(1, ...to.holds.get(bus)?.values() ?? []), heard = reach === undefined ? { gain: 1, pan: 0 } : placed(node, reach)
      for (const [key, { gain = 1 }] of ready) {
        const now = { gain: held * heard.gain * (yield* value(gain)), pan: heard.pan }, was = on.get(key)
        if (!was) to.tell({ _tag: "Start", tick: tree.tick, node: `${name}/${key}`, group, offset: played, ...now })
        else if (was.gain !== now.gain || was.pan !== now.pan) to.tell({ _tag: "Set", tick: tree.tick, node: `${name}/${key}`, ...now })
        on.set(key, now)
      }
      played++
    }))
    node.undo.push(stop)
  })
}) {}
export const hold = (bus: string, gain: number) => Effect.gen(function*() {
  const { holds } = yield* Device, node = yield* Making, key = {}, all = holds.get(bus) ?? new Map<object, number>()
  holds.set(bus, all.set(key, gain))
  node.undo.push(() => void all.delete(key))
})
