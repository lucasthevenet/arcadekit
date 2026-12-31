import { Effect, Schema } from "effect"
import { Known, Node, Node2D, Session } from "arcadekit"
import { Asset } from "arcadekit/assets"
import { Component, Prefab, World } from "arcadekit/ecs"
import { Level } from "arcadekit/level"
import { Bounds2, Bounds3, Vec2, Vec3 } from "arcadekit/math"
import { Room } from "arcadekit/server"

const LevelData = Level.define({ Coin: Schema.Struct({ points: Schema.Int }), Start: Schema.Struct({}) }, { tiles: ["Walls"] })
// @ts-expect-error only named editor formats are supported
Level.decode(LevelData, "tmx", {})
const Points = Component.value("Points", Schema.Int)
const coin = Prefab.make("Coin", { points: Points })
const world = World.define({ components: [Points] })
declare const plan: typeof LevelData.schema.Type
world.initial(writer => {
  const links = Level.spawn(plan, {
    Coin: s => writer.spawn(coin, { points: s.props.points }),
    Start: s => {
      // @ts-expect-error only coins carry points
      s.props.points
    }
  })
  Level.despawn(writer, links)
})
// @ts-expect-error all declared spawn kinds need a handler
Level.spawn(plan, { Coin: () => undefined })
class Coin extends Node.Service<Coin>()("Coin", {
  make: ({ at }: { readonly at: Node2D.At }) => Effect.as(Node2D.place(at), {})
}) {}
class Bank extends Node.Contract<Bank, { readonly open: boolean }>()("Bank") {}
class Purse extends Node.Service<Purse>()("Purse", { make: Node.process(Effect.asVoid(Bank)) }) {}
class Vault extends Node.Service<Vault>()("Vault", {
  make: Level.add(plan, { Coin: item => Purse.add(item.id), Start: "marker" })
}) {}
// @ts-expect-error a node that a handler adds asks for the bank, and nothing above has one
Effect.runPromise(Effect.scoped(Session.run(Node.simulation(Vault))))
Level.add(plan, { Coin: (item, at) => Coin.add(item.id, { at }), Start: "marker" })
// @ts-expect-error all declared object types need a handler
Level.add(plan, { Coin: (item, at) => Coin.add(item.id, { at }) })
// @ts-expect-error the map has no gems
Level.add(plan, { Coin: "marker", Start: "marker", Gem: "marker" })
// @ts-expect-error only coins carry points
Level.add(plan, { Coin: "marker", Start: item => Effect.succeed(item.props.points) })
// @ts-expect-error a map is there when a node is made, so a handler cannot wait for one that fails
Level.add(plan, { Coin: () => Effect.fail("late"), Start: "marker" })
Level.tileAt(plan, "Walls", Vec2.zero)
// @ts-expect-error a layer that the definition does not name
Level.tileAt(plan, "Wals", Vec2.zero)
// @ts-expect-error a map is immutable
plan.grids[0]!.data[0] = 4

const Other = Level.define({ Gem: Schema.Struct({}) })
const box = Bounds2.point(Vec2.zero), cube = Bounds3.point(Vec3.zero), around = Effect.succeed([box])
const mine = Level.asset(LevelData, "tiled", "/mine.tmj")
const Land = Level.world("Land", LevelData, { mine: { bounds: box, map: mine } })
class Plain extends Node.Service<Plain>()("Plain", { props: Schema.Struct(Land.props), make: ({ id, map }) => Effect.succeed({ id, map }) }) {}
class Kept extends Node.Service<Kept>()("Kept", {
  props: Schema.Struct({ ...Land.props, open: Schema.Boolean }), make: ({ open }) => Effect.succeed({ open })
}) {}
class Over extends Node.Service<Over>()("Over", {
  make: Effect.gen(function*() {
    const plain = yield* Land.stream("Sections", Plain, { around })
    yield* Land.stream("Kept", Kept, { around, props: id => ({ open: id === "mine" }) })
    // An ID is one of the world, and so is the map.
    const id: Effect.Effect<readonly "mine"[]> = Effect.map(plain.all, all => all.map(({ id }) => id))
    yield* Node.process(Effect.map(plain.all, all => all.map(({ map }) => Level.tileAt(map, "Walls", Vec2.zero))))
    return { id }
  })
}) {}
// Who may know a section makes it unknown whether one is there.
class Fogged extends Node.Service<Fogged>()("Fogged", {
  props: Schema.Struct(Land.props), make: ({ id }) => Effect.as(Known.only(Known.nobody), { id })
}) {}
class Foggy extends Node.Service<Foggy>()("Foggy", {
  make: Effect.gen(function*() {
    const fogged = yield* Land.stream("Sections", Fogged, { around })
    const known: Effect.Effect<readonly "mine"[]> = Effect.map(fogged.known, all => all.map(({ id }) => id))
    // @ts-expect-error a page cannot say that these are all
    const all: Effect.Effect<readonly unknown[]> = fogged.all
    // @ts-expect-error nor that one is not there
    yield* Node.process(fogged.of("mine"))
    yield* Node.process(Known.wait(fogged.of("mine")))
    // The server works out what is near, so that can ask for what a page may not know.
    yield* Land.stream("Others", Plain, { around: Effect.as(fogged.all, [box]) })
    return { known, all }
  })
}) {}
Room.open(Node.simulation(Foggy, { emits: [Land.Wanted], accepts: [Land.Arrived], authority: "server" }), { name: "land" })
// @ts-expect-error a game that hides sections says so
Room.open(Node.simulation(Foggy, { emits: [Land.Wanted], accepts: [Land.Arrived] }), { name: "land" })
const Game = Node.simulation(Over, { emits: [Land.Wanted], accepts: [Land.Arrived] })
class Quiet extends Node.Service<Quiet>()("Quiet", { make: Effect.succeed({}) }) {}
Room.open(Game, { name: "land", policies: [Land.load(Game)] }).pipe(Effect.scoped, Effect.provide(Asset.layer()), Effect.runPromise)
// @ts-expect-error whoever loads needs a store
Room.open(Game, { name: "land", policies: [Land.load(Game)] }).pipe(Effect.flatMap(room => room.advance), Effect.scoped, Effect.runPromise)
// @ts-expect-error a map of another definition
Level.world("Land", LevelData, { mine: { bounds: box, map: Level.asset(Other, "tiled", "/mine.tmj") } })
// @ts-expect-error a section with more props than its own needs `props`
Land.stream("Sections", Kept, { around })
// @ts-expect-error `props` gives what the section asks for
Land.stream("Sections", Kept, { around, props: () => ({ open: 1 }) })
// @ts-expect-error sections with a volume are not asked about flat boxes
Level.world("Sky", LevelData, { mine: { bounds: cube, map: mine } }).stream("Sections", Plain, { around })
// @ts-expect-error a section that the world does not have
Effect.flatMap(Land.stream("Sections", Plain, { around }), sections => sections.of("lake"))
// @ts-expect-error a game has to list what the stream announces
Effect.runPromise(Effect.scoped(Session.run(Node.simulation(Over, { accepts: [Land.Arrived] }))))
// @ts-expect-error and what it is told
Effect.runPromise(Effect.scoped(Session.run(Node.simulation(Over, { emits: [Land.Wanted] }))))
// @ts-expect-error a game that does not stream this world has nothing to load
Land.load(Node.simulation(Quiet))
// @ts-expect-error a bank that nobody above has, asked for by `around`
Effect.runPromise(Effect.scoped(Session.run(Node.simulation(class Lost extends Node.Service<Lost>()("Lost", {
  make: Effect.asVoid(Land.stream("Sections", Plain, { around: Effect.as(Bank, [box]) }))
}) {}, { emits: [Land.Wanted], accepts: [Land.Arrived] }))))
