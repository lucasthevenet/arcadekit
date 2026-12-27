import { Effect, Schema } from "effect"
import { Node, Node2D, Session } from "arcadekit"
import { Component, Prefab, World } from "arcadekit/ecs"
import { Level, Partition, Region } from "arcadekit/level"
import { Bounds2, Bounds3, Vec2, Vec3 } from "arcadekit/math"

const LevelData = Level.define({ Coin: Schema.Struct({ points: Schema.Int }), Start: Schema.Struct({}) }, { tiles: ["Walls"] })
const ref = Level.asset(LevelData, "tiled", "map.tmj")
const catalog = Partition.make([{ id: "mine", bounds: Bounds2.point(Vec2.zero), value: ref }])
const ids = Partition.interest(catalog, [Bounds2.point(Vec2.one)])
Region.load(catalog, ids)
const area = Partition.make3D([{ id: "tower", bounds: Bounds3.point(Vec3.zero), value: "tower" }])
// @ts-expect-error a 3D interest query needs volume bounds
Partition.interest(area, [Bounds2.point(Vec2.one)])
// @ts-expect-error use an asset catalog to load data
Region.load(area, ["tower"])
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
// @ts-expect-error region data is immutable
plan.grids[0]!.data[0] = 4
const state = Region.initial([{ id: "mine", value: plan }])
// @ts-expect-error must load a plan before activation
Region.schedule(state, { tick: 5, enter: [{ id: "new", value: ref }], leave: [] })
const snapshot: typeof LevelData.schema.Type = Region.activate(state, 1).state.active[0]!.value
void snapshot
