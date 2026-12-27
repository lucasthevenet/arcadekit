// What the recommended shape refuses. `node design/level/check.mjs` fails if one of these compiles.
import { Context, Effect, Layer, Schema } from "effect"
import { Node, Node2D, Node3D, Session } from "arcadekit"
import { Asset } from "arcadekit/assets"
import { Level } from "arcadekit/level"
import { Bounds2, Bounds3, Vec2, Vec3 } from "arcadekit/math"
import { Spatial2D, Spatial3D } from "arcadekit/spatial"

const Cave = Level.define({ objects: { Coin: Schema.Struct({ points: Schema.Int }) }, tiles: ["Walls"] })
class CaveMap extends Context.Service<CaveMap, typeof Cave.schema.Type>()("CaveMap") {}
declare const map: typeof Cave.schema.Type
class Run extends Node.Service<Run>()("Run", { make: Effect.as(CaveMap, {}) }) {}
class Room extends Node.Service<Room>()("Room", {
  props: Schema.Struct({ id: Schema.Literals(["a", "b"]), open: Schema.Boolean }), make: ({ open }) => Effect.succeed({ open })
}) {}
const box = Bounds2.point(Vec2.zero), cube = Bounds3.point(Vec3.zero), around = Effect.succeed([box])

// @ts-expect-error a layer the map does not have
Level.tileAt(map.tiles.Wals, Vec2.zero)
// @ts-expect-error an object type the map does not have
void map.objects.Gem
// @ts-expect-error the properties of a coin are typed
void map.objects.Coin[0]!.props.worth
// @ts-expect-error a map is content, so nobody writes into it
map.tiles.Walls[0]!.data[0] = 4
// @ts-expect-error `tmx` is no format
Level.decode(Cave, "tmx", {})
// @ts-expect-error a game that reads a map does not run without its layer
Effect.runPromise(Session.run(Node.simulation(Run)))
// @ts-expect-error a layer that loads needs an asset store
Effect.runPromise(Session.run(Node.simulation(Run)).pipe(Effect.provide(Layer.effect(CaveMap, Asset.acquire(Level.asset(Cave, "tiled", "x.tmj"))))))
// @ts-expect-error every id a section can have needs bounds
Level.stream("Rooms", Room, { sections: { a: box }, around, props: () => ({ open: true }) })
// @ts-expect-error a section with more props than its id needs `props`
Level.stream("Rooms", Room, { sections: { a: box, b: box }, around })
// @ts-expect-error sections with a volume are not asked about flat boxes
Level.stream("Rooms", Room, { sections: { a: cube, b: cube }, around, props: () => ({ open: true }) })
// @ts-expect-error an index of volumes needs volumes
Spatial3D.bvh([1, 2], () => box)
// @ts-expect-error a filter gets what the list holds
Spatial2D.bvh([1, 2], () => box).nearest(Vec2.zero, { where: (item: string) => item === "" })
// @ts-expect-error a place in space is no place in the plane
Node3D.near(Room, { from: { x: 0, y: 0 } })
// @ts-expect-error a page or a program is no node, so nothing is near it
Effect.runPromise(Node2D.near(Room))
