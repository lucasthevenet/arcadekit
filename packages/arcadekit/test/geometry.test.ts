/** What a match does with a mesh that no body has: in a state, in a message, in the text of a save and in props. */
import { Effect, Schema } from "effect"
import * as Base64 from "effect/encoding/Base64"
import { describe, expect, it } from "@effect/vitest"
import { Message, Node, Player, Session } from "arcadekit"
import { Body, Shape } from "arcadekit/physics/3d"
import { Room } from "arcadekit/server"
import { Transport } from "arcadekit/transport"
import { nameOf } from "../dist/internal/secret.js"
import { geometryIn, namingTiles, Shelf } from "../dist/internal/geometry.js"
import { greeting, receiveGreeting } from "../dist/internal/kernel/wire.js"
import { Tile } from "../dist/land/tile.js"

const key = "~arcadekit/Geometry"
const slope = (height: number) => Shape.mesh({ vertices: [0, 0, 0, 0, 0, 1, 1, height, 0], triangles: [0, 1, 2] })
const Mesh = Schema.toCodecJson(Shape.schema as Schema.Codec<Shape.Mesh>)

class Drew extends Message.player("Drew", { shape: Mesh }) {}
class Built extends Message.authority("Built", { shapes: Schema.Array(Mesh) }) {}
class Done extends Message.make("Done", { shape: Mesh }) {}
class Plan extends Node.Service<Plan>()("Plan", {
  make: Effect.fnUntraced(function*({ announces }: { readonly announces?: boolean }) {
    const plain = yield* Node.state<readonly Shape.Mesh[]>([]), checked = yield* Node.state<Shape.Mesh | null>(null, { schema: Schema.NullOr(Mesh) })
    yield* Node.connect(Player.joined, () => Effect.gen(function*() {
      yield* plain.set([slope(1), slope(2), { ...slope(1) }])
      yield* checked.set(slope(3))
      if (announces) yield* Node.announce(new Done({ shape: slope(1) }))
    }))
    return { plain: plain.get, checked: checked.get }
  })
}) {}
const Game = Node.simulation(Plan, { accepts: [Drew, Built], emits: [Done] })

it.effect("reads a save with the numbers of its meshes, with and without a schema", () => Effect.gen(function*() {
  const session = yield* Session.run(Game)
  yield* session.tick()
  const save = session.checkpoint(), again = yield* Session.run(Game, { resume: save })
  expect(again.checkpoint()).toBe(save)
  expect(Object.keys(JSON.parse(save).geometry)).toEqual([1, 2, 3].map(height => slope(height)[key]).toSorted())
  const [one, two, copy] = again.read(({ plain }) => plain), three = again.read(({ checked }) => checked)
  expect([one, two, copy, three].map(mesh => Shape.read(mesh!).vertices[7])).toEqual([1, 2, 1, 3])
}))

it.effect("refuses a mesh in a message, whoever says it", () => Effect.gen(function*() {
  const session = yield* Session.run(Game), message = "holds a mesh, and a message brings none along. Send its name or a number instead, and look the mesh up"
  expect(() => session.tell(Player.Id.make("0"), new Drew({ shape: slope(1) }))).toThrow(`Drew ${message}`)
  expect(() => session.submit(new Built({ shapes: [slope(1)] }))).toThrow(`Built ${message}`)
  yield* session.tick()
  const announcing = yield* Session.run(Game, { props: { announces: true } })
  expect(String((yield* Effect.flip(announcing.tick())).cause)).toContain(`Done ${message}`)
}))

/** Messages with the name under which a value names its geometry, which no page of this game sends. */
describe("a message that somebody wrote to look like a mesh", () => {
  class Label extends Message.player("Label", { tags: Schema.Record(Schema.String, Schema.String), json: Schema.fromJsonString(Schema.Record(Schema.String, Schema.String)) }) {}
  class Board extends Node.Service<Board>()("Board", {
    make: Effect.gen(function*() {
      const tags = yield* Node.state<Readonly<Record<string, string>>>({}), names = yield* Node.state<Readonly<Record<string, string>>>({})
      yield* Node.connect(Player.anyone.told(Label), ({ data }) => Effect.andThen(
        tags.set({ ...data.tags, ...data.json }), names.set(Object.fromEntries(Object.values(data.tags).map(name => [name, "red"])))))
      return { tags: tags.get, names: names.get }
    })
  }) {}
  const wrote = { key: { MARK: "x" }, text: { a: "MARK" }, json: {}, "json that spells it in another way": {} }
  it.effect.each((Object.keys(wrote) as (keyof typeof wrote)[]).flatMap(where => ([undefined, "server"] as const).map(authority => [where, authority] as const)))(
    "is ignored, and the match can still be saved: as a %s, authority %s", ([where, authority]) => Effect.gen(function*() {
      const session = yield* Session.run(Node.simulation(Board, { accepts: [Label], ...(authority && { authority }) })) as any, player = Player.Id.make("0")
      const say = (mark: string) => {
        const label = new Label({ tags: wrote[where], json: where.startsWith("json") ? { MARK: "x" } : {} })
        const sent = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(Label.prototype), "~arcadekit/Message/Player")!.get!.call(label)
        return Object.defineProperty(label, "~arcadekit/Message/Player", { value: JSON.parse(JSON.stringify(sent).replaceAll("MARK", mark)) })
      }
      session.tell(player, say("plain"))
      yield* session.tick()
      const before = session.read((board: any) => board.names), tags = session.read((board: any) => board.tags)
      expect(JSON.stringify([before, tags])).toContain("plain")
      session.tell(player, say(where === "json that spells it in another way" ? "\\\\u007earcadekit/Geometry" : key))
      yield* session.tick()
      expect([session.read((board: any) => board.names), session.read((board: any) => board.tags)]).toEqual([before, tags])
      expect(() => session.checkpoint()).not.toThrow()
    }) as Effect.Effect<void>)
})

it.effect("does not save a mesh that is only a copy of the fields, and names the node", () => Effect.gen(function*() {
  const bare: Shape.Mesh = JSON.parse(JSON.stringify(slope(7)))
  class Copy extends Node.Service<Copy>()("Copy", { make: () => Effect.asVoid(Node.state([bare])) }) {}
  const session = yield* Session.run(Node.simulation(Copy))
  expect(() => session.checkpoint()).toThrow(`Copy: Nobody has the numbers of the geometry ${bare[key]}`)
  expect(() => Shape.read(bare)).toThrow("Make it with Shape.mesh")
}))

describe("a save that somebody wrote", () => {
  // The first word says that it is a mesh, and the second one how many numbers its vertices have. This is the triangle above.
  const corners = [0, 0, 0, 0, 0, 1, 1, 1, 0], bits = (...all: readonly number[]) => new Uint32Array(Float32Array.from(all).buffer)
  it.effect.each<[string, readonly number[], string]>([
    ["names a vertex it lacks, which would trap the solver", [1, 9, ...bits(...corners), 0, 1, 3], "Triangle 0 of the mesh names vertex 3, and there are 3"],
    ["has a vertex that is no number", [1, 9, ...bits(...corners.with(4, NaN)), 0, 1, 2], "Vertex 1 of the mesh is not finite in 32 bits"],
    ["has more vertices than numbers", [1, 90, ...bits(...corners), 0, 1, 2], "These are not the numbers of a mesh"],
    ["has half a triangle", [1, 9, ...bits(...corners), 0, 1], "These are not the numbers of a mesh"],
    ["is of another kind", [2, 9, ...bits(...corners), 0, 1, 2], "These are not the numbers of a mesh"],
    ["is empty", [], "These are not the numbers of a mesh"]
  ])("is refused when a mesh %s", ([, words, message]) => Effect.gen(function*() {
    const session = yield* Session.run(Game)
    yield* session.tick()
    const save = JSON.parse(session.checkpoint()), numbers = Uint32Array.from(words)
    save.geometry[nameOf(numbers)] = Base64.encode(new Uint8Array(numbers.buffer))
    const failed = yield* Effect.flip(Session.run(Game, { resume: JSON.stringify(save) }))
    expect(failed.message).toBe(`InvalidCheckpoint: ${message}`)
  }))
})

it.effect("comes to a server with the props of whoever calls", () => Effect.gen(function*() {
  const [theirs, ours] = yield* Transport.pair(), Props = Schema.Struct({ ground: Body.schema })
  const props = { ground: Body.fixed({ shape: slope(1) }) }
  yield* theirs.send(greeting({ room: "hills", game: "Plan", rules: 1, props: props as unknown as Schema.Json, pass: null, seats: [0] }))
  const { ground: { shape } } = Schema.decodeUnknownSync(Props)((yield* Room.greet(ours)).props)
  expect(shape).toEqual(props.ground.shape)
  expect(Shape.read(shape as Shape.Mesh)).toEqual(Shape.read(slope(1)))
}))

it("has room in a greeting for the names of all the tiles that a page may have, beside large props", () => {
  const holds = Array.from({ length: 1100 }, (_, i) => `t:${String(i).padStart(22, "A")}`)
  const props = "x".repeat(65_300), said = receiveGreeting(greeting({ room: "hills", game: "Plan", rules: 1, props, pass: null, seats: [0], holds }))
  expect(said.props).toBe(props)
  expect(said.holds).toEqual(holds.slice(0, 1024))
})

it("takes no tile of a land for a mesh", () => {
  const tile = namingTiles([new Tile(new Int32Array(1024))]), all = new Shelf([...geometryIn(tile), ...geometryIn(slope(1))])
  const shapes = [tile[key][0]!, slope(1)[key]].map(name => ({ kind: "mesh", [key]: name, min: slope(1).min, max: slope(1).max }))
  for (const shape of shapes) all.equip(shape, "Plan")
  expect(shapes.map(shape => Schema.is(Shape.schema)(shape))).toEqual([false, true])
})
