/**
 * Bodies as nodes. One server per game holds the solver's state. After every node has processed, it hands the solver the
 * bodies in the order they joined, writes back what moved and tells both sides of each new contact.
 */
import type * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import * as Option from "effect/Option"
import type * as Schema from "effect/Schema"
import type * as Entity from "../../ecs/Entity.js"
import { jsonOf } from "../../internal/json.js"
import { cellOf, type Ref, refOf, type Signal, signalOf, type State } from "../../internal/node/cell.js"
import { stepOf, whole } from "../../internal/node/clock.js"
import { placeOf, poseOf } from "../../internal/node/place.js"
import type { Measured } from "../../internal/node/look.js"
import {
  Channel, type Codec, Current, type Live, Making, pathOf, reach, recallClock, rest, type Server, type Space, touch, type Tree
} from "../../internal/node/tree.js"
import { type Load, PhysicsDebug, PhysicsLoad, PhysicsServices } from "../../internal/world.js"
import type * as Physics from "../Physics.js"
import { frames } from "./frames.js"

/** The solver knows a body by the id of its node. An id is never used again, so there is one generation. */
export const entityOf = (ref: Ref): Entity.Ref => ({ index: ref.node, generation: 1 })
const nodeRef = (entity: Entity.Ref): Ref => Object.freeze({ node: entity.index })

/** Which bodies a question is about. */
export interface Filter extends Omit<Physics.Filter, "exclude"> {
  readonly exclude?: Ref
}
export interface Hit<V> extends Omit<Physics.Hit<V>, "entity"> {
  readonly node: Ref
}

/** Questions about where bodies are, as of the last tick. */
export interface Queries<V, P, S> {
  readonly raycast: (origin: V, direction: V, distance: number, filter?: Filter) => Effect.Effect<Option.Option<Hit<V>>, never, Current>
  readonly castShape: (
    shape: S, pose: P, direction: V, distance: number, filter?: Filter
  ) => Effect.Effect<Option.Option<Hit<V>>, never, Current>
  readonly overlap: (shape: S, pose: P, filter?: Filter) => Effect.Effect<readonly Ref[], never, Current>
  readonly point: (point: V, filter?: Filter) => Effect.Effect<readonly Ref[], never, Current>
}

/** What every body hears. */
export interface Touch {
  /** Another body starts to touch this one. */
  readonly entered: Signal<Ref>
  /** Another body stops touching this one. A body that was freed says nothing, so ask `touching` to count. */
  readonly exited: Signal<Ref>
  /** The bodies that touch this one now. */
  readonly touching: Effect.Effect<readonly Ref[]>
}

export interface SlideOptions<V> extends Omit<Physics.CharacterOptions<V>, "exclude"> {
  readonly exclude?: Ref
}
export interface Slide<V> {
  /** The velocity that is left after what stood in the way. */
  readonly velocity: V
  readonly grounded: boolean
  readonly collisions: readonly { readonly node: Ref; readonly normal: V; readonly point: V }[]
}

/** A body that moves by itself, whatever node it is under. */
export interface Rigid<B, V, P, M> extends Touch {
  /** Where the body is. Setting it moves the body there without anything in between. */
  readonly pose: State<P>
  readonly velocity: State<M>
  /** What the body is made of. Setting it builds the body anew, for a new shape or other groups. */
  readonly definition: State<B>
  /** Add an impulse, which the next step applies, once time passes for the node. Only a dynamic body takes one. */
  readonly push: (impulse: Partial<M>) => Effect.Effect<void>
  /**
   * Move a kinematic body for one tick at up to this velocity, sliding along what is in the way. While time stands still
   * for the node, the body stays where it is and the answer is that of a whole tick.
   */
  readonly slide: (velocity: V, options?: SlideOptions<V>) => Effect.Effect<Slide<V>>
}

/** A shape that notices bodies and stops none. It is placed on its node, so it goes where the node goes. */
export interface Area<P> extends Touch {
  readonly pose: State<P>
}

interface Row<B> extends Physics.Paced {
  readonly entity: Entity.Ref
  readonly body: B
  readonly pose: Record<string, number>
  readonly velocity: Record<string, number>
  readonly impulse: Record<string, number>
}

interface Part<B, M> {
  readonly definition: () => B
  readonly velocity: (State<M> & { readonly at: number }) | undefined
  readonly impulse: (State<M> & { readonly at: number }) | undefined
  readonly entered: Channel
  readonly exited: Channel
}

export interface Options<Settings, B, V, P, S, M, F, Id> {
  readonly dimension: 2 | 3
  readonly engine: Context.Key<Id, Physics.Solver<Settings, B, any, V, F, S>>
  readonly settings: Settings
  readonly schema: Schema.Codec<B>
  readonly space: Space<P>
  /** No motion at all, with every component a motion has. */
  readonly still: M
  /** The solver's own form of a pose: numbers it reads and writes in place. */
  readonly flat: (pose: P) => Record<string, number>
  readonly pose: (flat: Readonly<Record<string, number>>) => P
}

/** The parts both dimensions share. `configure` makes the settings of a game from what it was given. */
export function bodies<Settings, B extends { readonly kind: string }, V extends object, P extends object, S, M extends object, F, Id>(
  options: Options<Settings, B, V, P, S, M, F, Id>
) {
  const { dimension, engine, schema, space, still, flat, pose: posed } = options
  const key = `Physics${dimension}D`
  const definitions = jsonOf(schema)
  type BodyPart = Part<B, M>
  type Frame = Physics.Frame<V, F, S>
  type Solving = Server & Measured & { settings: Settings }

  const same = (a: object, b: object): boolean => Object.entries(a).every(([name, value]) => {
    const other = b[name as never] as unknown
    return typeof value === "object" && value !== null ? same(value, other as object) : value === other
  })
  const partOf = (node: Live) => node.parts.get(key) as BodyPart | undefined

  const define = (settings: Settings) =>
    frames<Settings, B, any, V, F, S, string, Id>({ name: `${key}.Frame`, dimension, engine, settings, body: schema })
  const defined = new Map<string, ReturnType<typeof define>>()
  /** Every tree of a game reads the frames of the others, so games with the same settings share a definition. */
  function definitionOf(settings: Settings) {
    const text = JSON.stringify(settings), found = defined.get(text) ?? define(settings)
    defined.set(text, found)
    return found
  }

  function serve(tree: Tree, settings: Settings, configured: boolean): Solving {
    const { frame, step } = definitionOf(settings)
    const written = jsonOf(frame.schema as unknown as Schema.ConstraintCodec<unknown, unknown>)
    const system = { [PhysicsServices]: tree.services }
    /** The last frame, if all its bodies had the same time. The solver has nothing to put back in them then. */
    let even: unknown
    const server: Solving = {
      settings,
      value: frame.initial(),
      idle: () => !configured && !tree.nodes().some(partOf),
      initial: frame.initial,
      codec: { encode: written.encode, decode: frame[PhysicsLoad] as Load } satisfies Codec,
      measure: () => frame[PhysicsDebug](server.value as Frame),
      step: Effect.suspend(() => {
        const nodes = tree.nodes().filter(node => !node.freed && partOf(node)).sort((a, b) => a.id - b.id)
        const before = server.value as Frame
        // Most games leave time alone, and pay nothing for this.
        const usual = before === even && nodes.every(node => !node.clock)
        const steps = usual ? [] : nodes.map(node => partOf(node)!.definition().kind === "fixed" ? undefined : stepOf(node))
        // The step is that of the fastest body, so when all are slow they have a smaller one and none has to be scaled.
        const top = steps.reduce<number>((top, step = 0) => Math.max(top, step), 0) || whole
        const rows = nodes.map((node, i): Row<B> => {
          const { definition, velocity, impulse } = partOf(node)!, speed = (steps[i] ?? top) / top
          const at = flat(poseOf(node, space))
          // A pose that is worked out anew each tick, or not written back, must not differ from the solver's by a rounding.
          if (!velocity || speed === 0) for (const name in at) at[name] = Math.fround(at[name]!)
          return {
            entity: entityOf(refOf(node)), body: definition(), speed: usual ? undefined : speed, pose: at,
            velocity: { ...velocity ? node.cells[velocity.at] as M : still } as Record<string, number>,
            impulse: { ...impulse ? node.cells[impulse.at] as M : still } as Record<string, number>
          }
        })
        if (rows.length === 0 && before.contacts.length === 0) return Effect.void
        const forEach = (visit: (row: Row<B>) => undefined): undefined => { rows.forEach(visit) }
        const now = step(system, before, { count: rows.length, forEach }, tree.dt * (top / whole))
        server.value = now
        even = steps.every((step = top) => step === top) ? now : undefined
        const put = (node: Live, at: number, value: object) => {
          if (same(value, node.cells[at] as object)) return
          touch(node)
          node.cells[at] = Object.freeze(value)
        }
        rows.forEach(({ pose, velocity, speed }, i) => {
          const node = nodes[i]!, part = partOf(node)!
          if (!part.velocity || speed === 0) return
          put(node, node.place!.cell!, posed(pose))
          put(node, part.velocity.at, velocity)
          put(node, part.impulse!.at, still)
        })
        return Effect.forEach(now.contacts.filter(({ phase }) => phase !== "stay"), ({ phase, a, b }) => {
          const one = tree.byId.get(a.index), two = tree.byId.get(b.index)
          if (!one || !two || one.freed || two.freed) return Effect.void
          const tell = (to: Live, other: Live) => partOf(to)![phase === "begin" ? "entered" : "exited"].tell(refOf(other))
          return Effect.andThen(tell(one, two), Effect.suspend(() => one.freed || two.freed ? Effect.void : tell(two, one)))
        }, { discard: true })
      })
    }
    return server
  }

  function serverOf(tree: Tree, settings?: Settings): Solving {
    const found = tree.servers.get(key) as Solving | undefined
    if (found) return found
    const made = serve(tree, settings ?? options.settings, settings !== undefined)
    tree.servers.set(key, made)
    return made
  }
  const frameOf = (tree: Tree) => serverOf(tree).value as Frame

  function touches(node: Live, entered: Channel, exited: Channel): Touch {
    return {
      entered: signalOf(entered), exited: signalOf(exited),
      touching: Effect.sync(() => {
        reach(node)
        return frameOf(node.tree).contacts.flatMap(({ phase, a, b }) =>
          phase === "end" || a.index !== node.id && b.index !== node.id ? [] : [nodeRef(a.index === node.id ? b : a)])
          .filter(ref => node.tree.byId.get(ref.node)?.freed === false)
      })
    }
  }

  const only = (node: Live) => {
    if (partOf(node)) throw new TypeError(`${pathOf(node)} has a body already. Add a node for the second one`)
    serverOf(node.tree)
  }

  /** Say how the physics of the whole game works. */
  const configure = (settings: Settings): Effect.Effect<void, never, Making | Id> => Effect.map(Making, ({ tree, parent }) => {
    if (parent) throw new TypeError("The root of the game sets up its physics")
    const found = tree.servers.get(key) as Solving | undefined
    if (!found) serverOf(tree, settings)
    // The root is made again after a deep rollback, with the same settings.
    else if (JSON.stringify(found.settings) !== JSON.stringify(settings)) {
      throw new TypeError("Set up the physics before the first body is added")
    }
  })

  const rigid = (definition: B, at: P, motion: M): Effect.Effect<Rigid<B, V, P, M>, never, Making | Id> =>
    Effect.map(Making, node => {
      only(node)
      const pose = placeOf(node, space, at, true)
      const velocity = cellOf<M>(node, { ...still, ...motion }), impulse = cellOf<M>(node, still)
      const kind = cellOf(node, definition, definitions)
      const entered = new Channel({ node, at: node.signals++ }), exited = new Channel({ node, at: node.signals++ })
      node.parts.set(key, {
        definition: () => node.cells[kind.at] as B, velocity, impulse, entered, exited
      } satisfies BodyPart)
      const { tree } = node
      return {
        ...touches(node, entered, exited), pose, velocity, definition: kind,
        push: by => impulse.update(before => {
          const sum = { ...before } as Record<string, number>
          for (const [name, value] of Object.entries(by) as [string, number][]) sum[name] = (sum[name] ?? 0) + value
          return sum as M
        }),
        slide: (wanted, { exclude, ...given } = {}) => Effect.suspend(() => {
          const scaled = (by: V, k: number) =>
            Object.fromEntries(Object.entries(by).map(([name, n]) => [name, (n as number) * k])) as V
          recallClock(node)
          // While time stands still it finds out what it would do in a tick, and does that when time goes on.
          const seconds = tree.dt * ((stepOf(node) || whole) / whole)
          const motion = Option.getOrUndefined(frameOf(tree).moveCharacter(
            entityOf(refOf(node)), scaled(wanted, seconds), { ...given, ...(exclude && { exclude: entityOf(exclude) }) }
          ))
          // The solver meets a body on the tick after it joined. Until then nothing can be in its way.
          const left = motion ? scaled(motion.movement, 1 / seconds) : scaled(wanted, 1)
          return Effect.as(velocity.update(now => ({ ...now, ...left })), {
            velocity: left, grounded: motion?.grounded ?? false,
            collisions: motion?.collisions.map(({ entity, ...hit }) => ({ ...hit, node: nodeRef(entity) })) ?? []
          })
        })
      }
    })

  const area = (definition: B, at: P): Effect.Effect<Area<P>, never, Making | Id> => Effect.map(Making, node => {
    only(node)
    const pose = placeOf(node, space, at, false)
    const entered = new Channel({ node, at: node.signals++ }), exited = new Channel({ node, at: node.signals++ })
    node.parts.set(key, { definition: () => definition, velocity: undefined, impulse: undefined, entered, exited } satisfies BodyPart)
    return { ...touches(node, entered, exited), pose }
  })

  const asked = <A>(ask: (frame: Frame) => A) => Effect.map(Current, node => ask(frameOf(rest(node))))
  const filtered = ({ exclude, ...filter }: Filter = {}): Physics.Filter =>
    ({ ...filter, ...(exclude && { exclude: entityOf(exclude) }) })
  const hit = Option.map(({ entity, ...found }: Physics.Hit<V>): Hit<V> => ({ ...found, node: nodeRef(entity) }))
  const queries: Queries<V, F, S> = {
    raycast: (origin, direction, distance, filter) =>
      asked(frame => hit(frame.raycast(origin, direction, distance, filtered(filter)))),
    castShape: (shape, pose, direction, distance, filter) =>
      asked(frame => hit(frame.castShape(shape, pose, direction, distance, filtered(filter)))),
    overlap: (shape, pose, filter) => asked(frame => frame.overlap(shape, pose, filtered(filter)).map(nodeRef)),
    point: (point, filter) => asked(frame => frame.point(point, filtered(filter)).map(nodeRef))
  }
  return { configure, rigid, area, queries }
}
