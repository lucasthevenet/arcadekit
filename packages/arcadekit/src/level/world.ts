/** A world in sections: which ones are near, how their maps are asked for, and the nodes that stand for them. */
import * as Effect from "effect/Effect"
import * as Option from "effect/Option"
import * as Schema from "effect/Schema"
import { acquire, type Store } from "../assets/Asset.js"
import type { Ref } from "../assets/reference.js"
import type { Game, Shape } from "../internal/kernel/game.js"
import { gather, offered } from "../internal/node/branches.js"
import { every, some } from "../internal/node/known.js"
import { type Kind, type Live, Making } from "../internal/node/tree.js"
import type { Declaration } from "../internal/protocol.js"
import * as Known from "../Known.js"
import type { Bounds2 } from "../math/Bounds2.js"
import type { Bounds3 } from "../math/Bounds3.js"
import * as Message from "../Message.js"
import * as Node from "../Node.js"
import * as Policy from "../Policy.js"
import * as Spatial2D from "../spatial/Spatial2D.js"
import * as Spatial3D from "../spatial/Spatial3D.js"
import type { Definition, Objects, Plan } from "./Level.js"

/** How many maps a game waits for at a time. */
const most = 4
/** Seconds until a game asks again. An answer is lost when its load fails, or when the server stops before it is there. */
const patience = 10

/** The sections that `stream` keeps. */
export interface Sections<in Id extends string, out Shape> {
  /** Those whose map has arrived, in the order they came in. */
  readonly all: Effect.Effect<readonly Shape[]>
  /** One of them. Nothing until its map has arrived, so a game can hold players at the border. */
  readonly of: (id: Id) => Effect.Effect<Option.Option<Shape>>
}
/** The sections of a class with `Known.only`. A page may know only some of them. */
export interface HiddenSections<in Id extends string, out Shape> {
  /** Those that this machine knows of, in the order they came in. On the server that is all of them. */
  readonly known: Effect.Effect<readonly Shape[]>
  /** All of them, which a page cannot say. */
  readonly all: Effect.Effect<readonly Shape[], Known.Unknown>
  /** One of them. A page cannot say that it is not there. */
  readonly of: (id: Id) => Effect.Effect<Option.Option<Shape>, Known.Unknown>
}
type Streamed<Id extends string, Shape, R> = [Extract<R, Node.Hides>] extends [never] ? Sections<Id, Shape> : HiddenSections<Id, Shape>
interface Own<Id extends string, Map> {
  readonly id: Id
  readonly map: Map
}
/** As in `Player.each`: a class that needs more than its own props is not taken without `props`. */
type OnlyOwn<Props, Id extends string, Map> = Own<Id, Map> extends Props ? unknown
  : { readonly "~arcadekit/Missing": "This class needs `props`" }
type Unlisted = { readonly "~arcadekit/Missing": "List `Wanted` in emits and `Arrived` in accepts" }
type Streaming<Name extends string, Self, R, R1> =
  | Node.Current | Node.Making | Node.Wiring | Exclude<Node.Open<Self, R>, Node.Hides> | Node.Deferred<R1>
  | Node.Deferred<Node.Accepts<`${Name}.Arrived`> | Node.Announces<`${Name}.Wanted`>>

/** A world in sections. The authority has the maps, and a game is told one when a player comes near. */
export interface World<Name extends string, T extends Objects, L extends string, Id extends string, B> {
  /** The props that every section node has. */
  readonly props: { readonly id: Schema.Codec<Id, string>; readonly map: Definition<T, L>["schema"] }
  /** What a game asks for. It lists this in `emits`. */
  readonly Wanted: Declaration<`${Name}.Wanted`, { readonly ids: Schema.$Array<Schema.Codec<Id, string>> }>
  /** What it is told. It lists this in `accepts`. */
  readonly Arrived: Declaration<`${Name}.Arrived`, World<Name, T, L, Id, B>["props"]> & { readonly source: "authority" }
  /**
   * Keep a node for each section that touches a box of `around`, from the tick its map arrives in. It ends when no box
   * touches the section any more, and everything it added goes with it. `around` runs on every tick, as a handler.
   *
   * `props` runs once for each section that comes in, and its answer is saved with the node. A section that comes back
   * starts anew, so that is the place for what should last, such as which coins are gone.
   *
   * In a game with `authority: "server"` only the server works out which sections there are. With `Known.only` in the class,
   * a page gets the maps of those sections that its players may know, and does not hear of the others.
   */
  readonly stream: {
    <Self, Offered, S extends Offered, Props extends Own<Id, Plan<T, L>>, R, R1, R2 = never>(
      name: string, type: Node.Class<Self, Offered, Props, R, string, S>,
      options: {
        readonly around: Effect.Effect<readonly B[], Known.Unknown, R1>
        readonly props: (id: Id) => Omit<NoInfer<Props>, "id" | "map"> | Effect.Effect<Omit<NoInfer<Props>, "id" | "map">, Known.Unknown, R2>
      }
    ): Effect.Effect<Streamed<Id, S, R>, never, Streaming<Name, Self, R, R1 | R2>>
    <Self, Offered, S extends Offered, Props, R, R1>(
      name: string, type: Node.Class<Self, Offered, Props, R, string, S> & OnlyOwn<Props, Id, Plan<T, L>>,
      options: { readonly around: Effect.Effect<readonly B[], Known.Unknown, R1> }
    ): Effect.Effect<Streamed<Id, S, R>, never, Streaming<Name, Self, R, R1>>
  }
  /**
   * What the authority runs, in `policies` of the room or the session. It loads what a game asks for. A load that fails is
   * logged, and so is a map that is too large for a packet of the room. The game asks again after ten seconds.
   */
  readonly load: <S extends Shape>(
    game: Game<S, unknown> & (`${Name}.Wanted` extends S["sent"]["_tag"] ? `${Name}.Arrived` extends S["heard"]["_tag"] ? unknown : Unlisted : Unlisted)
  ) => Policy.Authority<never, Store>
}

/** What a game waits for, and the tick it asked in. */
const Asked = Schema.Array(Schema.Struct({ id: Schema.String, at: Schema.Int }))

type Run<A = void> = Effect.Effect<A, never, Node.Current>
interface Options {
  readonly around: Run<readonly unknown[]>
  readonly props?: (id: string) => object | Run<object>
}

/**
 * Describe a world that is too large to be there at once. Each section has its bounds, flat or with a volume, and the asset
 * of its map. `name` tells the messages of two worlds of one game apart.
 *
 * The maps stay with the authority. A game asks for a section when a player comes near, and every machine gets the map in
 * the same tick, in a message that is recorded. So a load may take its time, and a replay needs no files. A game waits
 * for four maps at a time.
 *
 * @example
 * ```ts
 * import { Effect, Schema } from "effect"
 * import { Input, Node, Node2D, Player } from "arcadekit"
 * import { Asset } from "arcadekit/assets"
 * import { Level } from "arcadekit/level"
 * import { Bounds2, Vec2 } from "arcadekit/math"
 * import { Room } from "arcadekit/server"
 *
 * const Ground = Level.define({ Rock: Schema.Struct({}) })
 * const places = {
 *   mine: { bounds: Bounds2.make(Vec2.zero, Vec2.make(1024, 1024)), map: Level.asset(Ground, "tiled", "/land/mine.tmj") },
 *   lake: { bounds: Bounds2.make(Vec2.make(1024, 0), Vec2.make(2048, 1024)), map: Level.asset(Ground, "tiled", "/land/lake.tmj") }
 * }
 * const Land = Level.world("Land", Ground, places)
 * const Pad = Input.actions("Pad", { Walk: Input.vector() })
 *
 * class Rock extends Node.Service<Rock>()("Rock", { make: (at: Node2D.At) => Effect.as(Node2D.place(at), {}) }) {}
 * class Section extends Node.Service<Section>()("Section", {
 *   props: Schema.Struct(Land.props),
 *   make: Effect.fn(function*({ id, map }) {
 *     yield* Node2D.place(places[id].bounds.min)
 *     yield* Level.add(map, { Rock: (item, at) => Rock.add(item.id, at) })
 *     return { id }
 *   })
 * }) {}
 * class Walker extends Node.Service<Walker>()("Walker", {
 *   make: Effect.gen(function*() {
 *     const at = yield* Node.state(Vec2.make(100, 100))
 *     yield* Node.process(Effect.gen(function*() {
 *       const { Walk } = yield* Input.read(Pad), dt = yield* Node.delta
 *       yield* at.update(now => Vec2.add(now, Vec2.scale(Walk, 60 * dt)))
 *     }))
 *     return { sight: Effect.map(at.get, at => Bounds2.fromCenter(at, Vec2.make(800, 600))) }
 *   })
 * }) {}
 * class Overworld extends Node.Service<Overworld>()("Overworld", {
 *   make: Effect.gen(function*() {
 *     const walkers = yield* Player.each("Walkers", Walker)
 *     const sections = yield* Land.stream("Sections", Section, {
 *       around: Effect.flatMap(walkers.all, Effect.forEach(walker => walker.sight))
 *     })
 *     return { sections: sections.all }
 *   })
 * }) {}
 *
 * const Game = Node.simulation(Overworld, { input: [Pad], emits: [Land.Wanted], accepts: [Land.Arrived] })
 * export const serve = Room.open(Game, { name: "land", policies: [Land.load(Game)] }).pipe(Effect.provide(Asset.layer()))
 * ```
 */
export function world<
  const Name extends string, T extends Objects, L extends string, Id extends string, B extends Bounds2 | Bounds3
>(
  name: Name, map: Definition<T, L>,
  sections: Readonly<Record<Id, { readonly bounds: B; readonly map: Ref<Plan<T, L>> }>>
): World<Name, T, L, Id, B> {
  const known = new Map(Object.entries<{ readonly bounds: B; readonly map: Ref<Plan<T, L>> }>(sections))
  const ids = [...known.keys()].sort(), bounds = (id: string) => known.get(id)!.bounds as never
  // An index of volumes refuses a flat box, so one section with a volume decides for all.
  const index: { readonly overlap: (area: never) => readonly string[] } =
    ids.some(id => "z" in known.get(id)!.bounds.min) ? Spatial3D.bvh(ids, bounds) : Spatial2D.bvh(ids, bounds)
  const props = {
    id: Schema.String.check(Schema.makeFilter(id => known.has(id) || `${name} has no section ${JSON.stringify(id)}`)),
    map: map.schema
  }
  const Wanted = Message.make(`${name}.Wanted`, { ids: Schema.Array(props.id) })
  const Arrived = Message.authority(`${name}.Arrived`, props)

  const stream = (group: string, type: Kind, { around, props: more = () => ({}) }: Options) => Effect.gen(function*() {
    const nodes = yield* gather(group, `Sections/${type.key}`, type, undefined, (holder, living) => {
      const idOf = (node: Live) => (node.props as { readonly id: string }).id, { tree } = holder
      const all = Effect.sync(() => living().map(offered))
      return {
        ids: Effect.sync(() => living().map(idOf)),
        add: (props: object) => Effect.suspend(() => holder.join!(props)),
        free: (gone: (id: string) => boolean) => Effect.sync(() => {
          for (const node of living()) if (gone(idOf(node))) tree.free(node)
        }),
        offers: {
          all: every(tree, type.key, all), known: all,
          of: (id: string) => some(tree, type.key, Effect.sync(() =>
            Option.map(Option.fromUndefinedOr(living().find(node => idOf(node) === id)), offered)))
        }
      }
    })
    // What a game waits for says where its players are. Without it no page works out what is near, so the server does that.
    const hidden = (yield* Making).tree.secret && { known: Known.nobody }
    // An answer takes as long as it takes, however fast time goes in here.
    const asked = (yield* Node.state([] as typeof Asked.Type, { schema: Asked, ...hidden })) as Node.State<typeof Asked.Type>
    const dt = yield* Node.delta
    const near = Effect.map(around, areas => new Set(areas.flatMap(area => index.overlap(area as never))))

    yield* Node.connect(Node.told(Arrived), ({ id, map }) => Effect.gen(function*() {
      const waiting = yield* asked.get
      // It was asked for twice, and the first answer was only late.
      if (!waiting.some(one => one.id === id)) return
      yield* asked.set(waiting.filter(one => one.id !== id))
      if (!(yield* near).has(id)) return
      const given = more(id), own = Effect.isEffect(given) ? yield* given as Run<object> : given
      yield* nodes.add({ ...own, id, map })
    }))
    yield* Node.process(Effect.gen(function*() {
      const before = yield* asked.get, wanted = yield* near, tick = yield* Node.tick, wait = patience / dt
      yield* nodes.free(id => !wanted.has(id))
      const here = yield* nodes.ids
      const waiting = before.filter(({ at }) => tick - at < wait), late = before.filter(({ id, at }) => tick - at >= wait && wanted.has(id))
      const missing = [...wanted].filter(id => !here.includes(id) && !before.some(one => one.id === id)).sort()
      // What was asked for in vain comes last, or a few broken maps would keep all others away.
      const next = [...missing, ...late.map(({ id }) => id)].slice(0, Math.max(0, most - waiting.length))
      if (next.length > 0) yield* Node.announce(new Wanted({ ids: next }), hidden || undefined)
      if (next.length > 0 || waiting.length + late.length < before.length) {
        yield* asked.set([...waiting, ...late.filter(({ id }) => !next.includes(id)), ...next.map(id => ({ id, at: tick }))])
      }
    }))
    return nodes.offers
  })

  const load = (game: Game<Shape, unknown>) => {
    const one = (id: string) => Effect.scoped(acquire(known.get(id)!.map)).pipe(
      Effect.map(map => [new Arrived({ id, map })]),
      Effect.catch(error => Effect.as(Effect.logError(`The section ${id} of ${name} did not load`, error), []))
    )
    return Object.freeze({
      ...Policy.onConfirmed(game as never, Wanted as never, ({ message }: Policy.Occasion<typeof Wanted>) =>
        Effect.map(Effect.forEach(message.ids, one, { concurrency: "unbounded" }), all => all.flat() as never[])),
      oversized: (message: { readonly _tag: string }, size: number, limit: number) => Effect.logError(
        `The section ${(message as typeof Arrived.Type).id} of ${name} has a map of ${size} characters, and a packet of this room holds ${limit}. Divide the section`
      )
    })
  }
  return Object.freeze({ props, Wanted, Arrived, stream, load }) as never
}
