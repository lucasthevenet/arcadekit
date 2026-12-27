/**
 * What a match is sent of this machine's input. The page maps each frame before the session has it, so the wire, a
 * rollback and a replay hold the mapped frame, and no other machine learns where the camera points.
 */
import { Effect, Option } from "effect"
import { describe, expect, it } from "vitest"
import { Input, Node, Player, Seat, Session } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Vec2 } from "arcadekit/math"
import { Replay } from "arcadekit/replay"
import { Story } from "arcadekit/testing"
import { changes, inRoom } from "./page-room.ts"
import { many } from "./hosting.ts"

const Pad = Input.actions("Field", {
  Move: Input.vector({ steps: 127 }),
  Lean: Input.axis(),
  PanX: Input.axis(),
  PanY: Input.axis(),
  Jump: Input.button()
})
const PadKeys = Input.bind(Pad, {
  Move: { x: [Input.keys("KeyA", "KeyD")], y: [Input.keys("KeyW", "KeyS")] },
  Lean: [],
  PanX: [Input.wheel("x")],
  PanY: [Input.wheel("y")],
  Jump: [Input.key("Space")]
})
const Camera = Input.actions("Camera", {
  Turn: Input.axis(), Map: Input.button()
})
const CameraKeys = Input.bind(Camera, { Turn: [Input.padAxis("RightX")], Map: [Input.key("KeyM")] })
const [me, rival] = ["0", "1"].map(id => Player.Id.make(id)) as [Player.Id, Player.Id]

/** A runner who remembers how the pad stood on every tick: `path[n]` is tick n + 1. */
class Runner extends Node.Service<Runner>()("Runner", {
  make: Effect.fnUntraced(function*({ player }: { readonly player: Player.Id }) {
    const path = yield* Node.state<readonly (readonly number[])[]>([])
    const pan = yield* Node.state<readonly (readonly number[])[]>([]), lean = yield* Node.state(0)
    const jumps = yield* Node.state(0)
    yield* Node.connect(Player.of(player).pressed(Pad.Jump), () => jumps.update(n => n + 1))
    yield* Node.process(Effect.gen(function*() {
      const { Move, Lean, PanX, PanY } = yield* Player.of(player).read(Pad)
      yield* path.update(path => [...path, [Move.x, Move.y]])
      yield* lean.set(Lean)
      yield* pan.update(pan => [...pan, [PanX, PanY]])
    }))
    return { ran: Effect.all({ path: path.get, pan: pan.get, jumps: jumps.get, lean: lean.get }) }
  })
}) {}
/** Two lanes, one for each of the members the match is made for. */
class Field extends Node.Service<Field>()("Field", {
  make: Effect.fnUntraced(function*() {
    const mine = yield* Runner.add("Mine", { player: me }), theirs = yield* Runner.add("Theirs", { player: rival })
    return { mine: mine.ran, theirs: theirs.ran }
  })
}) {}
const FieldGame = Node.simulation(Field, { input: [Pad] })
const online = many(FieldGame, { room: "room", seats: 2 })

/** Where an axis of 127 steps stands for this value. */
const stepped = (n: number) => Math.round(n * 127) / 127 || 0
/** What a match reads of the keys D and W when the camera stands like this. The steps may leave it a bit longer than 1. */
const turned = (yaw: number) => {
  const { x, y } = Vec2.rotate(Vec2.make(Math.SQRT1_2, -Math.SQRT1_2), yaw), way = Vec2.make(stepped(x), stepped(y))
  return Vec2.toTuple(Vec2.scale(way, 1 / Math.max(1, Vec2.length(way))))
}

/** The camera of the page. No other machine learns of it. */
const camera = Effect.gen(function*() {
  const yaw = yield* Node.state(0)
  yield* Node.process(Effect.gen(function*() {
    const { Turn } = yield* Seat.of(Seat.first).read(Camera)
    yield* yaw.update(yaw => yaw + Turn * 0.4)
  }))
  return yaw.get
})

/** Turns the stick of one player by the camera of the page. */
class Turner extends Node.Service<Turner>()("Turner", {
  make: ({ yaw }: { readonly yaw: Effect.Effect<number> }) =>
    Input.map(Pad, ({ Move }) => Effect.map(yaw, yaw => ({ Move: Vec2.rotate(Move, yaw) })))
}) {}

/** A map that covers the field, and takes the pad from it. */
class Chart extends Node.Service<Chart>()("Chart", { make: () => Seat.anyone.capture([Pad]) }) {}
class Lobby extends Node.Service<Lobby>()("Lobby", {
  make: Effect.fnUntraced(function*() {
    const yaw = yield* camera
    const match = yield* Session.add("Field", online.game, { at: Session.room("room") })
    yield* Seat.each("Turners", Turner, { in: match, props: () => ({ yaw }) })
    const charts = yield* Node.group("Chart", Chart)
    yield* Node.connect(Seat.anyone.pressed(Camera.Map), Effect.fnUntraced(function*() {
      if ((yield* charts.all).length > 0) yield* charts.free()
      else yield* charts.spawn()
    }))
    return { yaw, match }
  })
}) {}
const FieldView = Browser.node(Field, h => h.p.children("field"))
const LobbyView = Browser.node(Lobby, (h, { match }) => h.div(h.session(match, FieldView)))
const lobby = Story.run(LobbyView).pipe(Effect.provide(Input.layer(PadKeys, CameraKeys)))

const running = (x: number): Input.Frame => ({ actions: { [Pad.Move.x.id]: x }, groups: [] })
/** The newest tick the page predicts, which a runner has a place on its path for. */
const tickOf = (story: Story.Local) => Effect.map(story.look(Field, field => field.mine), ran => ran!.path.length)

describe("an online session", () => {
  it("is sent the stick as the camera turned it when it was sampled, and never turns it again", () =>
    inRoom(online, lobby, ({ story, host, beat, play }) => Effect.gen(function*() {
      yield* story.hold(0, Pad.Move, { x: 1, y: -1 })
      yield* story.hold(0, Camera.Turn, 0.5)
      /** By tick: the vector it must have been sent with, and what this page thought its rival did in it. */
      const expected = new Map<number, readonly number[]>(), guessed = new Map<number, readonly number[]>()
      const steps = new Set<number>()
      let jumps = 0
      for (let i = 0; i < 180; i++) {
        const yaw = yield* story.read(lobby => lobby.yaw), from = yield* tickOf(story)
        if (i % 11 === 5) {
          yield* story.click(Runner, Pad.Jump)
          jumps++
        }
        yield* story.tick()
        const to = yield* tickOf(story)
        for (let tick = from + 1; tick <= to; tick++) expected.set(tick, turned(yaw))
        guessed.set(to, (yield* story.look(Field, field => field.theirs))!.path[to - 1]!)
        steps.add(to - from)
        // The clock of the room runs slow and then fast, and the rival keeps turning round.
        yield* beat(i % 6 === 0 ? i < 90 ? 0 : 2 : 1, running(i % 9 < 4 ? 1 : -1))
      }
      yield* play(20)

      const ran = host.session.read(field => field.mine), chased = host.session.read(field => field.theirs)
      // The page predicted no tick, one tick and two ticks at a time, and it predicted some of them wrong.
      expect([...steps].sort()).toEqual([0, 1, 2])
      expect([...guessed].filter(([tick, guess]) => String(chased.path[tick - 1]) !== String(guess)).length).toBeGreaterThan(5)
      expect(expected.size).toBeGreaterThan(150)
      expect(new Set([...expected.values()].map(String)).size).toBeGreaterThan(100)
      expect([...expected].filter(([tick, way]) => !way.every((n, i) => Math.abs(n - ran.path[tick - 1]![i]!) < 1e-9))).toEqual([])
      expect(Math.max(...ran.path.map(way => Vec2.length(Vec2.make(way[0]!, way[1]!))))).toBeLessThan(1 + 1e-9)
      expect(ran.jumps).toBe(jumps)

      // The recording holds what was sent, so a replay needs no camera.
      const recording = Option.getOrThrow(yield* story.read(lobby => lobby.match.recording))
      const replayed = (yield* Replay.run(FieldGame, recording)).state.game.read(field => field.mine)
      expect(replayed.path.length).toBeGreaterThan(150)
      expect(replayed.path).toEqual(ran.path.slice(0, replayed.path.length))
      expect(replayed.jumps).toBe(jumps)
    })))

  it("shows the newest prediction after several ticks without a paint", () =>
    inRoom(online, lobby, ({ story }) => Effect.gen(function*() {
      const before = yield* tickOf(story)
      yield* story.hold(0, Pad.Move, Vec2.unitX)
      yield* story.tick(3)
      const now = Option.getOrThrow(yield* story.read(lobby => lobby.match.predicted(field => field.mine)))
      const agreed = Option.getOrThrow(yield* story.read(lobby => lobby.match.read(field => field.mine)))
      expect(now.path.length).toBeGreaterThan(before + 1)
      expect(yield* story.look(Field, field => field.mine)).toEqual(now)
      expect(now.path.at(-1)).toEqual([1, 0])
      expect(agreed.path.at(-1)).toEqual([0, 0])
    })))

  it("keeps its connection and gets a centred stick while a map covers it", () =>
    inRoom(online, lobby, ({ story, host, play, links }) => Effect.gen(function*() {
      yield* story.hold(0, Pad.Move, Vec2.unitX)
      yield* play(10)
      for (let i = 0; i < 2; i++) {
        yield* story.click(Lobby, Camera.Map)
        yield* play(10)
      }
      yield* play(10)
      expect(changes(host.session.read(field => field.mine).path.map(String))).toEqual(["0,0", "1,0", "0,0", "1,0"])
      expect(links()).toEqual({ joined: 1, left: 0 })
    })))

  it("never gets a press that closed a menu, not even late on a tick it skipped", () => {
    class Menu extends Node.Service<Menu>()("Menu", {
      make: Effect.fnUntraced(function*() {
        yield* Seat.anyone.capture("all")
        yield* Node.connect(Seat.anyone.pressed(Pad.Jump), () => Node.free)
      })
    }) {}
    class Title extends Node.Service<Title>()("Title", {
      make: Effect.fnUntraced(function*() {
        yield* Session.add("Field", online.game, { at: Session.room("room") })
        const menus = yield* Node.group("Menu", Menu)
        yield* menus.spawn()
        return { open: Effect.map(menus.all, all => all.length > 0) }
      })
    }) {}
    const page = Story.run(Browser.node(Title, h => h.p.children("title"))).pipe(Effect.provide(Input.layer(PadKeys)))
    return inRoom(online, page, ({ story, host, play }) => Effect.gen(function*() {
      const jumps = () => host.session.read(field => field.mine).jumps
      // The room stands still, so the page gets as far ahead as it wants to be and takes no more ticks.
      yield* story.tick(6)
      const before = yield* tickOf(story)
      yield* story.press(0, Pad.Jump)
      yield* story.tick()
      expect([yield* tickOf(story), yield* story.read(title => title.open)]).toEqual([before, false])
      yield* play(20)
      expect(jumps()).toBe(0)
      yield* story.press(0, Pad.Jump)
      yield* play(20)
      expect(jumps()).toBe(1)
    }))
  })

  it("may be told where the player looks, on an axis that no device moves", () => {
    // The game aims, so every machine has to know the direction. The game turns by it.
    const Gun = Input.actions("Range", { Look: Input.axis({ steps: 32_767 }), Fire: Input.button() })
    const GunKeys = Input.bind(Gun, { Look: [], Fire: [Input.key("Space")] })
    class Range extends Node.Service<Range>()("Range", {
      make: Effect.fnUntraced(function*() {
        const faced = yield* Node.state<readonly number[]>([]), shots = yield* Node.state<readonly number[]>([])
        const look = Effect.map(Player.of(me).read(Gun), ({ Look }) => Look * Math.PI)
        yield* Node.connect(Player.of(me).pressed(Gun.Fire), () => Effect.flatMap(look, at => shots.update(shots => [...shots, at])))
        yield* Node.process(Effect.flatMap(look, at => faced.update(faced => [...faced, at])))
        return { faced: faced.get, shots: shots.get }
      })
    }) {}
    const range = many(Node.simulation(Range, { input: [Gun] }), { room: "room", seats: 2 })
    const wrapped = (yaw: number) => Math.atan2(Math.sin(yaw), Math.cos(yaw))
    class Sight extends Node.Service<Sight>()("Sight", {
      make: ({ yaw }: { readonly yaw: Effect.Effect<number> }) =>
        Input.map(Gun, () => Effect.map(yaw, yaw => ({ Look: wrapped(yaw) / Math.PI })))
    }) {}
    class Hunter extends Node.Service<Hunter>()("Hunter", {
      make: Effect.fnUntraced(function*() {
        const yaw = yield* camera
        const match = yield* Session.add("Range", range.game, { at: Session.room("room") })
        yield* Seat.each("Sights", Sight, { in: match, props: () => ({ yaw }) })
        return { yaw }
      })
    }) {}
    const page = Story.run(Browser.node(Hunter, h => h.p.children("range"))).pipe(Effect.provide(Input.layer(GunKeys, CameraKeys)))
    return inRoom(range, page, ({ story, host, play }) => Effect.gen(function*() {
      const tickOf = Effect.map(story.look(Range, range => range.faced), faced => faced!.length)
      const expected = new Map<number, number>()
      let fired = Number.NaN
      yield* story.hold(0, Camera.Turn, 0.5)
      for (let i = 0; i < 40; i++) {
        const yaw = wrapped(yield* story.read(hunter => hunter.yaw)), from = yield* tickOf
        if (i === 25) {
          yield* story.click(Range, Gun.Fire)
          fired = yaw
        }
        yield* play(1)
        for (let tick = from + 1, to = yield* tickOf; tick <= to; tick++) expected.set(tick, yaw)
      }
      yield* play(15)
      const faced = host.session.read(range => range.faced), shots = host.session.read(range => range.shots)
      const off = (a: number, b: number) => Math.abs(wrapped(a - b))
      expect(expected.size).toBeGreaterThan(30)
      expect(Math.max(...[...expected].map(([tick, yaw]) => off(faced[tick - 1]!, yaw)))).toBeLessThan(1e-4)
      // It went all the way round.
      expect(Math.min(...expected.values())).toBeLessThan(-3)
      expect(Math.max(...expected.values())).toBeGreaterThan(3)
      expect(shots.length).toBe(1)
      expect(off(shots[0]!, fired)).toBeLessThan(1e-4)
    }))
  })

  it("counts every notch of a mapped wheel once, on the ticks it skips and on the ticks it doubles", () => {
    // Only the wheel moves to the side, and it moves both axes. The map drifts to the right by itself.
    class Drift extends Node.Service<Drift>()("Drift", {
      make: Input.map(Pad, ({ PanX }) => Effect.succeed({ PanX: PanX / 2 + 0.25, PanY: PanX / -2 }))
    }) {}
    class Chart extends Node.Service<Chart>()("Chart", {
      make: Effect.gen(function*() {
        yield* Seat.each("Drifts", Drift, { in: yield* Session.add("Field", online.game, { at: Session.room("room") }) })
      })
    }) {}
    const page = Story.run(Browser.node(Chart, h => h.p.children("map"))).pipe(Effect.provide(Input.layer(PadKeys)))
    return inRoom(online, page, ({ story, host, beat, play }) => Effect.gen(function*() {
      const start = yield* tickOf(story)
      let notches = 0
      for (let i = 0; i < 120; i++) {
        const notch = i % 5 === 0
        yield* story.hold(0, Pad.PanX, notch ? 1 : 0)
        yield* story.tick()
        notches += Number(notch)
        yield* beat(i % 6 === 0 ? i < 60 ? 0 : 2 : 1)
      }
      yield* play(15)
      const pan = host.session.read(field => field.mine).pan.slice(start).map(String)
      expect(new Set(pan)).toEqual(new Set(["0.25,0", "0.75,-0.5"]))
      expect(pan.filter(at => at === "0.75,-0.5").length).toBe(notches)
    }))
  })
})

describe("a session of this machine", () => {
  const pages = (change: (values: Input.Values<typeof Pad>, seat: Seat.Id) => { readonly Move?: Vec2.Vec2; readonly Lean?: number }) => {
    class Mapper extends Node.Service<Mapper>()("Mapper", {
      make: Effect.gen(function*() {
        const { id } = yield* Seat.Me
        yield* Input.map(Pad, values => Effect.sync(() => change(values, id)))
      })
    }) {}
    class Couch extends Node.Service<Couch>()("Couch", {
      make: Effect.gen(function*() {
        const match = yield* Session.add("Field", FieldGame)
        yield* Seat.each("Mappers", Mapper, { in: match })
        return { match }
      })
    }) {}
    const View = Browser.node(Couch, (h, { match }) => h.div(h.session(match, FieldView)))
    return Story.run(View).pipe(Effect.provide(Input.layerSeats([{ controls: [PadKeys] }, { controls: [PadKeys] }])))
  }

  it("is sent each seat's frame as the page maps it, held to the range of its axes", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const story = yield* pages(({ Move, Jump }, seat) =>
        seat === 0 ? {} : { Lean: Move.x * -9, ...(Jump && { Move: Vec2.make(0, 9) }) })
      yield* story.hold(0, Pad.Move, Vec2.unitX)
      yield* story.hold(1, Pad.Move, Vec2.unitX)
      yield* story.tick(2)
      const last = (whose: "mine" | "theirs") => Effect.map(story.look(Field, field => field[whose]), ran =>
        ({ at: ran!.path.at(-1), lean: ran!.lean, jumps: ran!.jumps }))
      expect(yield* last("mine")).toEqual({ at: [1, 0], lean: 0, jumps: 0 })
      // What it leaves out stays as it was, and an axis it sends too far stops at the end.
      expect(yield* last("theirs")).toEqual({ at: [1, 0], lean: -1, jumps: 0 })
      // It may read a button. The press itself goes on as it came.
      yield* story.hold(1, Pad.Jump, true)
      yield* story.tick()
      expect(yield* last("theirs")).toEqual({ at: [0, 1], lean: -1, jumps: 1 })
    }))))

  it("fails the tick when the mapping throws, and says why", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      let camera = true
      const story = yield* pages(() => {
        if (!camera) throw new Error("no camera")
        return {}
      })
      yield* story.tick(2)
      camera = false
      const failure = yield* Effect.flip(story.tick())
      expect(failure).toMatchObject({ _tag: "TickFailed", tick: 3, cause: { message: "Page/Couch/Mappers/#: no camera" } })
    }))))

  it("refuses to be sent anything but axes this way", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const story = yield* pages(() => ({ Jump: 1 }) as {})
      const failure = yield* Effect.flip(story.tick())
      expect(String(failure.cause)).toContain("Field.Jump is not an axis. Only an axis or a vector can be mapped")
    }))))
})
