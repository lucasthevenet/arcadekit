/**
 * Bodies as nodes. One server per game holds the solver's state. After every node has processed, it hands the solver the
 * bodies in the order they joined, writes back what moved and tells both sides of each new contact.
 */
import * as Arr from "effect/Array"
import type * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import * as Option from "effect/Option"
import * as Predicate from "effect/Predicate"
import type * as Schema from "effect/Schema"
import type * as Entity from "../../ecs/Entity.js"
import { unknown } from "../../internal/errors.js"
import { geometryOf } from "../../internal/geometry.js"
import { jsonOf } from "../../internal/json.js"
import { cellOf, type Ref, refOf, type Signal, signalOf, type State } from "../../internal/node/cell.js"
import type { Area as Missed } from "../../internal/node/missing.js"
import { placeOf, poseOf } from "../../internal/node/place.js"
import type { Measured } from "../../internal/node/look.js"
import { deltaOf, type Time, timeIn } from "../../internal/node/time.js"
import {
  Channel, type Codec, Current, type Image, type Live, Making, pathOf, reach, rest, type Server, type Space, touch, type Tree, write
} from "../../internal/node/tree.js"
import { PhysicsDebug, PhysicsServices } from "../../internal/world.js"
import type * as Physics from "../Physics.js"
import { frames } from "./frames.js"
import type { Way } from "./missing.js"

/** The solver knows a body by the id of its node. An id is never used again, so there is one generation. */
export const entityOf = (ref: Ref): Entity.Ref => ({ index: ref.node, generation: 1 })
const nodeRef = (entity: Entity.Ref): Ref => Object.freeze({ node: entity.index })
const forSolver = <O extends { readonly exclude?: Ref | readonly Ref[] }>({ exclude, ...options }: O) =>
  ({ ...options, ...(exclude && { exclude: Arr.ensure(exclude).map(entityOf) }) })

/** Which bodies a question is about. */
export interface Filter extends Omit<Physics.Filter, "exclude"> {
  /** The nodes to leave out, one or a list. The bodies of nodes below them stay in. A node that is gone leaves out nothing. */
  readonly exclude?: Ref | readonly Ref[]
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
  /** The nodes to go through, one or a list, as in a `Filter`. */
  readonly exclude?: Ref | readonly Ref[]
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
  /** Add an impulse, which the next step applies. Only a dynamic body takes one. */
  readonly push: (impulse: Partial<M>) => Effect.Effect<void>
  /** Move a kinematic body for one tick at up to this velocity, sliding along what is in the way. */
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
  /** The number of a node says when it joined, but not in a game with secrets. The rows are in that order in both. */
  readonly inTurn: boolean
}

interface Part<B, M> {
  readonly definition: () => B
  readonly velocity: (State<M> & { readonly at: number }) | undefined
  readonly impulse: (State<M> & { readonly at: number }) | undefined
  readonly entered: Channel
  readonly exited: Channel
  readonly time: Time
}

/** What the land of a match is to its bodies. */
export interface Lands<G extends Physics.Ground = any> {
  readonly of: (tree: Tree) => G | undefined
  readonly same: (one: Physics.Ground | undefined, other: Physics.Ground | undefined) => boolean
  /** A ground that is not the one of now, as JSON. */
  readonly save: (ground: Physics.Ground, now: G | undefined) => unknown
  readonly load: (written: any, now: G | undefined) => Physics.Ground
}

/** What becomes of bodies and rays near an area where a page lacks something. */
export interface Missing<At, V, M, Shape> {
  /** Whether a body touches one of the areas while it moves like this for so many seconds. */
  readonly meets: (areas: readonly Missed[], shape: Shape, at: At, by: V | M, seconds: number) => boolean
  /** How far something gets before it touches one, or Infinity. A ray has no shape, and what stays where it is has no way. */
  readonly wayTo: (areas: readonly Missed[], at: At, way?: Way<V>, shape?: Shape) => number
}

export interface Options<Settings, B extends { readonly shape: object }, V, P, S, M, F, Id> {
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
  /** Only for bodies in space. */
  readonly lands?: Lands
  readonly missing?: Missing<V | P | F, V, M, B["shape"] | S>
}

/** The parts both dimensions share. `configure` makes the settings of a game from what it was given. */
export function bodies<Settings, B extends { readonly kind: string; readonly shape: object }, V extends object, P extends object, S, M extends object, F, Id>(
  options: Options<Settings, B, V, P, S, M, F, Id>
) {
  const { dimension, engine, schema, space, still, flat, pose: posed, lands, missing } = options
  const key = `Physics${dimension}D`
  const definitions = jsonOf(schema)
  type BodyPart = Part<B, M>
  type Frame = Physics.Frame<V, F, S>
  /** A motion in the time of the match, for a body that has another one. The solver keeps 32 bits of it. */
  const paced = (motion: object, pace: number): Record<string, number> => pace === 1 ? { ...motion } as Record<string, number>
    : Object.fromEntries(Object.entries(motion as Record<string, number>).map(([name, value]) => [name, Math.fround(value * pace)]))
  /** The least time in which the solver looks what touches what. */
  const instant = 1e-6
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

  /**
   * The nodes with a body, in the order they joined, and what the solver is told of each. One that comes to an area where
   * something is missing stands still, because nobody can say what it falls on or runs into there.
   */
  function bodiesOf(tree: Tree, areas: readonly Missed[] = []) {
    const nodes = tree.nodes().filter(node => !node.freed && partOf(node)).sort((a, b) => a.seq - b.seq)
    const rows = nodes.map((node): Row<B> => {
      const { definition, velocity, impulse, time } = partOf(node)!, body = definition()
      const waits = areas.length > 0 && velocity !== undefined &&
        missing?.meets(areas, body.shape, poseOf(node, space), node.cells[velocity.at] as M, tree.dt), pace = waits ? 0 : time.pace
      const at = flat(poseOf(node, space))
      // A pose that is worked out anew each tick must not differ from the solver's by a rounding.
      if (!velocity) for (const name in at) at[name] = Math.fround(at[name]!)
      return {
        entity: entityOf(refOf(node)), body, pose: at, pace, inTurn: tree.secret !== undefined,
        velocity: paced(velocity ? node.cells[velocity.at] as M : still, pace),
        impulse: paced(impulse ? node.cells[impulse.at] as M : still, pace)
      }
    })
    return { nodes, rows }
  }
  const each = (rows: readonly Row<B>[]) =>
    ({ count: rows.length, forEach: (visit: (row: Row<B>) => undefined): undefined => { rows.forEach(visit) } })

  function serve(tree: Tree, settings: Settings, configured: boolean): Solving {
    const { frame, step, without, load, groundOf } = definitionOf(settings)
    const written = jsonOf(frame.schema as unknown as Schema.ConstraintCodec<unknown, unknown>)
    const system = { [PhysicsServices]: tree.services }
    const server: Solving = {
      settings,
      value: frame.initial(),
      idle: () => !configured && !tree.nodes().some(partOf) && !lands?.of(tree),
      initial: frame.initial,
      codec: {
        // The land is in its own nodes. But a handler can have changed that after the step, and the bodies stood on what was
        // there before. Without that, a match that is loaded would not go on as the one that was saved.
        encode: value => {
          const data = written.encode(value), stood = groundOf(value as Frame), now = lands?.of(tree)
          return !lands || lands.same(stood, now) ? data : { frame: data, stood: stood ? lands.save(stood, now) : null }
        },
        decode: (json, services) => {
          const now = lands?.of(tree)
          if (!Predicate.hasProperty(json, "stood")) return load(json, services, now)
          return load((json as unknown as { frame: unknown }).frame, services, json.stood === null ? undefined : lands!.load(json.stood, now))
        }
      } satisfies Codec,
      without: (value, nodes) => without(value as Frame, nodes.map(node => entityOf({ node }))),
      measure: () => frame[PhysicsDebug](server.value as Frame),
      proceed(guessed) { server.value = guessed ?? standing(tree, settings) },
      step: Effect.suspend(() => {
        const { nodes, rows } = bodiesOf(tree, tree.ahead ? tree.missing : [])
        const before = server.value as Frame, ground = lands?.of(tree)
        if (rows.length === 0 && before.contacts.length === 0 && (!lands || lands.same(ground, groundOf(before)))) return Effect.void
        const now = step(system, before, each(rows), tree.dt, ground)
        server.value = now
        const put = (node: Live, at: number, value: object) => {
          if (same(value, node.cells[at] as object)) return
          touch(node)
          write(node, at, Object.freeze(value))
        }
        rows.forEach(({ pose, velocity, pace = 1 }, i) => {
          const node = nodes[i]!, part = partOf(node)!
          // A body that stands still keeps its velocity, and the impulses that wait for it.
          if (!part.velocity || pace === 0) return
          put(node, node.place!.cell!, posed(pose))
          put(node, part.velocity.at, pace === 1 ? velocity : Object.fromEntries(Object.entries(velocity).map(([name, value]) => [name, value / pace])))
          put(node, part.impulse!.at, still)
        })
        // Those who meet are told in the order in which they joined, which is the same on a page.
        const met = now.contacts.filter(({ phase }) => phase !== "stay").flatMap(({ phase, substep, a, b }) => {
          const one = tree.byId.get(a.index), two = tree.byId.get(b.index)
          if (!one || !two) return []
          return [one.seq < two.seq ? { phase, substep, one, two } : { phase, substep, one: two, two: one }]
        }).sort((a, b) => a.substep - b.substep || a.one.seq - b.one.seq || a.two.seq - b.two.seq)
        return Effect.forEach(met, ({ phase, one, two }) => {
          if (one.freed || two.freed) return Effect.void
          // Land hears nothing.
          const tell = (to: Live, other: Live) => !partOf(to) ? Effect.void : partOf(to)![phase === "begin" ? "entered" : "exited"].tell(refOf(other))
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
  /**
   * The bodies as they stand. A page that a room tells of its part of a game gets nothing of the solver, which could say
   * something of the bodies it does not know. So it puts those it knows in a world of its own, and lets no time go by.
   */
  function standing(tree: Tree, settings: Settings): Frame {
    const { frame, step } = definitionOf(settings), rows = bodiesOf(tree).rows.map(row => ({ ...row, velocity: { ...still }, impulse: { ...still } }))
    const ground = lands?.of(tree)
    return rows.length === 0 && !ground ? frame.initial()
      : step({ [PhysicsServices]: tree.services }, frame.initial(), each(rows as never), instant, ground)
  }
  /** The bodies of the commits that a room told of, for those that somebody asked. */
  const told = new WeakMap<Image, Frame>()
  function frameOf(tree: Tree): Frame {
    const { value, settings } = serverOf(tree)
    // On the machine that runs the match the solver stood on all of the ground, and a player may know another one.
    const hides = tree.part && !!lands && !lands.same(lands.of(tree), definitionOf(settings).groundOf(value as Frame))
    if (tree.ahead || !tree.told && !hides) return value as Frame
    const { image } = tree.at!, found = told.get(image) ?? standing(tree, settings)
    told.set(image, found)
    return found
  }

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

  /** Get ready for the one body of a node. Its first definition comes from `make`, and so does the geometry in that. */
  const only = (node: Live, { shape }: B) => {
    if (partOf(node)) throw new TypeError(`${pathOf(node)} has a body already. Add a node for the second one`)
    serverOf(node.tree)
    const geometry = geometryOf(shape)
    if (geometry) node.gives.push({ geometry, again: !node.tree.strayed })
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
      only(node, definition)
      const pose = placeOf(node, space, at, true)
      const velocity = cellOf<M>(node, { ...still, ...motion }), impulse = cellOf<M>(node, still)
      const kind = cellOf(node, definition, definitions)
      const entered = new Channel({ node, at: node.signals++ }), exited = new Channel({ node, at: node.signals++ })
      node.parts.set(key, {
        definition: () => node.cells[kind.at] as B, velocity, impulse, entered, exited, time: timeIn(node)
      } satisfies BodyPart)
      const { tree } = node
      return {
        ...touches(node, entered, exited), pose, velocity, definition: kind,
        push: by => impulse.update(before => {
          const sum = { ...before } as Record<string, number>
          for (const [name, value] of Object.entries(by) as [string, number][]) sum[name] = (sum[name] ?? 0) + value
          return sum as M
        }),
        slide: (wanted, options = {}) => Effect.suspend(() => {
          const scaled = (by: V, k: number) =>
            Object.fromEntries(Object.entries(by).map(([name, n]) => [name, (n as number) * k])) as V
          const dt = deltaOf(node)
          if (tree.unsure.length > 0 && missing?.meets(tree.unsure, (node.cells[kind.at] as B).shape, poseOf(node, space), wanted, dt)) throw unknown
          const motion = dt === 0 ? undefined : Option.getOrUndefined(frameOf(tree).moveCharacter(
            entityOf(refOf(node)), scaled(wanted, dt), forSolver(options)
          ))
          // The solver meets a body on the tick after it joined. Until then nothing can be in its way.
          const left = motion ? scaled(motion.movement, 1 / dt) : scaled(wanted, 1)
          return Effect.as(velocity.update(now => ({ ...now, ...left })), {
            velocity: left, grounded: motion?.grounded ?? false,
            collisions: motion?.collisions.map(({ entity, ...hit }) => ({ ...hit, node: nodeRef(entity) })) ?? []
          })
        })
      }
    })

  const area = (definition: B, at: P): Effect.Effect<Area<P>, never, Making | Id> => Effect.map(Making, node => {
    only(node, definition)
    const pose = placeOf(node, space, at, false)
    const entered = new Channel({ node, at: node.signals++ }), exited = new Channel({ node, at: node.signals++ })
    node.parts.set(key, { definition: () => definition, velocity: undefined, impulse: undefined, entered, exited, time: timeIn(node) } satisfies BodyPart)
    return { ...touches(node, entered, exited), pose }
  })

  /** Ask the bodies. `far` says how far the question gets before it comes to an area where something is missing, and `of` how far the answer is. */
  const asked = <A>(ask: (frame: Frame) => A, far: (areas: readonly Missed[], missing: Missing<V | P | F, V, M, B["shape"] | S>) => number, of: (answer: A) => number) =>
    Effect.map(Current, node => {
      const tree = rest(node), answer = ask(frameOf(tree))
      if (missing && tree.unsure.length > 0) {
        const way = far(tree.unsure, missing)
        if (way !== Infinity && of(answer) > way) throw unknown
      }
      return answer
    })
  const reachOf = Option.match<number, Hit<V>>({ onNone: () => Infinity, onSome: ({ distance }) => distance })
  const hit = Option.map(({ entity, ...found }: Physics.Hit<V>): Hit<V> => ({ ...found, node: nodeRef(entity) }))
  const queries: Queries<V, F, S> = {
    raycast: (origin, direction, distance, filter = {}) =>
      asked(frame => hit(frame.raycast(origin, direction, distance, forSolver(filter))),
        (areas, { wayTo }) => wayTo(areas, origin, { direction, distance }), reachOf),
    castShape: (shape, pose, direction, distance, filter = {}) =>
      asked(frame => hit(frame.castShape(shape, pose, direction, distance, forSolver(filter))),
        (areas, { wayTo }) => wayTo(areas, pose, { direction, distance }, shape), reachOf),
    overlap: (shape, pose, filter = {}) => asked(frame => frame.overlap(shape, pose, forSolver(filter)).map(nodeRef),
      (areas, { wayTo }) => wayTo(areas, pose, undefined, shape), () => Infinity),
    point: (point, filter = {}) => asked(frame => frame.point(point, forSolver(filter)).map(nodeRef),
      (areas, { wayTo }) => wayTo(areas, point), () => Infinity)
  }
  return { configure, rigid, area, queries, used: ({ tree }: Live): void => { serverOf(tree) } }
}
