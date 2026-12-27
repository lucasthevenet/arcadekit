// What the design refuses. `node design/level/check.mjs` fails if one of these compiles.
import { Effect, Schema } from "effect"
import { Node, Node2D, Session } from "arcadekit"
import { Level } from "arcadekit/level"
import { Bounds2, Bounds3, Vec2, Vec3 } from "arcadekit/math"
import { Spatial2D, Spatial3D } from "arcadekit/spatial"

const Cave = Level.define({ Coin: Schema.Struct({ points: Schema.Int }), Start: Schema.Struct({}) }, { tiles: ["Walls"] })
const Other = Level.define({ Gem: Schema.Struct({}) })
declare const map: typeof Cave.schema.Type
const box = Bounds2.point(Vec2.zero), cube = Bounds3.point(Vec3.zero), around = Effect.succeed([box])
const Land = Level.world("Land", Cave, { mine: { bounds: box, map: Level.asset(Cave, "tiled", "/mine.tmj") } })
class Coin extends Node.Service<Coin>()("Coin", { make: (at: Node2D.At) => Effect.as(Node2D.place(at), {}) }) {}
class Plain extends Node.Service<Plain>()("Plain", { props: Schema.Struct(Land.props), make: ({ id }) => Effect.succeed({ id }) }) {}
class Kept extends Node.Service<Kept>()("Kept", {
  props: Schema.Struct({ ...Land.props, open: Schema.Boolean }), make: ({ open }) => Effect.succeed({ open })
}) {}
class Over extends Node.Service<Over>()("Over", { make: Land.stream("Sections", Plain, { around }) }) {}
const Game = Node.simulation(Over, { emits: [Land.Wanted], accepts: [Land.Arrived] })
class Quiet extends Node.Service<Quiet>()("Quiet", { make: Effect.succeed({}) }) {}
void Land.load(Game)

// @ts-expect-error a layer the map does not have
Level.tileAt(map, "Wals", Vec2.zero)
// @ts-expect-error an object type without a handler
Level.add(map, { Coin: (item, at) => Coin.add(item.id, at) })
// @ts-expect-error an object type the map does not have
Level.add(map, { Coin: (item, at) => Coin.add(item.id, at), Start: "marker", Gem: "marker" })
// @ts-expect-error the properties of a coin are typed
Level.add(map, { Coin: item => Effect.succeed(item.props.worth), Start: "marker" })
// @ts-expect-error a map is content, so nobody writes into it
map.grids[0]!.data[0] = 4
// @ts-expect-error `tmx` is no format
Level.decode(Cave, "tmx", {})
// @ts-expect-error a map of another definition
Level.world("Land", Cave, { mine: { bounds: box, map: Level.asset(Other, "tiled", "/mine.tmj") } })
// @ts-expect-error a section with more props than its own needs `props`
Land.stream("Sections", Kept, { around })
// @ts-expect-error sections with a volume are not asked about flat boxes
Level.world("Sky", Cave, { mine: { bounds: cube, map: Level.asset(Cave, "gltf", "/mine.gltf") } }).stream("Sections", Plain, { around })
// @ts-expect-error a section that the world does not have
Effect.flatMap(Land.stream("Sections", Plain, { around }), sections => sections.of("lake"))
// @ts-expect-error a game has to list what the stream announces
Effect.runPromise(Effect.scoped(Session.run(Node.simulation(Over, { accepts: [Land.Arrived] }))))
// @ts-expect-error a game that does not stream this world has nothing to load
Land.load(Node.simulation(Quiet))
// @ts-expect-error an index of volumes needs volumes
Spatial3D.bvh([1, 2], () => box)
// @ts-expect-error a filter gets what the list holds
Spatial2D.bvh([1, 2], () => box).nearest(Vec2.zero, { where: (item: string) => item === "" })
// @ts-expect-error a page or a program is no node, so nothing is near it
Effect.runPromise(Spatial2D.nearest(Coin))
