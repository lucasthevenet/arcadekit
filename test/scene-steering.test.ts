/**
 * What a session is sent of this machine's input. The tree maps each frame before the session has it, so the wire, a
 * rollback and a replay hold the mapped frame, and no other machine learns where the camera points.
 */
import { Effect, Schema } from "effect"
import { describe, expect, it } from "vitest"
import { Input, Message, Player, Scene, Session } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Replay } from "arcadekit/replay"
import { Story } from "arcadekit/testing"
import { changes, inRoom } from "./scene-room.ts"

const Pad = Input.actions("Field", {
  MoveX: Input.axis([Input.keys("KeyA", "KeyD")], { steps: 127 }),
  MoveY: Input.axis([Input.keys("KeyW", "KeyS")], { steps: 127 }),
  PanX: Input.axis([Input.wheel("x")]),
  PanY: Input.axis([Input.wheel("y")]),
  Jump: Input.button([Input.key("Space")])
})
const Camera = Input.actions("Camera", {
  Turn: Input.axis([Input.padAxis("RightX")]), Map: Input.button([Input.key("KeyM")])
})
const [me, rival] = ["0", "1"].map(id => Player.Id.make(id)) as [Player.Id, Player.Id]

const vector = Schema.Tuple([Schema.Finite, Schema.Finite])
/** A runner who remembers how the pad stood on every tick: `path[n]` is tick n + 1. */
const Runner = Scene.simulation({
  name: "Runner", key: Player.Id, input: Pad,
  model: Schema.Struct({
    path: Schema.Array(vector), pan: Schema.Array(vector), jumps: Schema.Int
  })
})
const RunnerLogic = Runner.logic({
  init: () => ({ path: [], pan: [], jumps: 0 }),
  on: { Jump: $ => $.evolve({ jumps: n => n + 1 }) },
  step: $ => $.evolve({
    path: path => [...path, [$.input.MoveX, $.input.MoveY] as const],
    pan: pan => [...pan, [$.input.PanX, $.input.PanY] as const]
  })
})
const Field = Scene.simulation({ name: "Field" })
const FieldLogic = Field.logic({
  children: ({ players }) => ({ runners: players.map(key => Scene.child(RunnerLogic, { key })) })
})
const FieldView = Browser.scene(FieldLogic).make({ view: h => h.p.children("field") })

/** A stick no longer than one, turned by the camera. */
const turned = (x: number, y: number, yaw: number) => {
  const long = Math.max(1, Math.hypot(x, y)), sin = Math.sin(yaw), cos = Math.cos(yaw)
  return { MoveX: (x * cos - y * sin) / long, MoveY: (x * sin + y * cos) / long }
}
/** Where an axis of 127 steps stands for this value. */
const stepped = (n: number) => Math.round(n * 127) / 127 || 0

const Chart = Scene.local({ name: "Chart", captures: [Pad] })
const ChartLogic = Chart.logic({})
const Lobby = Scene.local({
  name: "Lobby", input: Camera, model: Schema.Struct({ yaw: Schema.Finite, chart: Schema.Boolean })
})
const LobbyLogic = Lobby.logic({
  init: () => ({ yaw: 0, chart: false }),
  children: ({ model }) => ({
    field: Session.online(FieldLogic, {
      room: "room", seats: 2, input: Input.map(Pad, ({ MoveX, MoveY }) => turned(MoveX, MoveY, model.yaw))
    }),
    chart: model.chart && Scene.child(ChartLogic)
  }),
  on: { Map: $ => $.evolve({ chart: open => !open }) },
  step: $ => $.evolve({ yaw: yaw => yaw + $.input.Turn * 0.4 })
})
const ChartView = Browser.scene(ChartLogic).make({ view: h => h.p.children("chart") })
const LobbyView = Browser.scene(LobbyLogic).make({
  view: (h, { chart }) => h.div(chart ? h.children.chart(ChartView) : h.children.field(FieldView))
})
const lobby = Story.run(LobbyView, { actions: [Pad, Camera] })
const match = Session.online(FieldLogic, { room: "room", seats: 2 })

const running = (x: number): Input.Frame => ({ actions: { [Pad.MoveX.id]: x }, groups: [], messages: [] })

describe("an online session", () => {
  it("is sent the stick as the camera turned it when it was sampled, and never turns it again", () =>
    inRoom(match, lobby, ({ story, host, beat, play }) => Effect.gen(function*() {
      const tickOf = Effect.map(story.view(Field), at => at!.tick)
      yield* story.hold(0, Pad.MoveX, 1)
      yield* story.hold(0, Pad.MoveY, -1)
      yield* story.hold(0, Camera.Turn, 0.5)
      /** By tick: the vector it must have been sent with, and what this page thought its rival did in it. */
      const expected = new Map<number, readonly number[]>(), guessed = new Map<number, readonly number[]>()
      const steps = new Set<number>()
      let jumps = 0
      for (let i = 0; i < 180; i++) {
        const { yaw } = (yield* story.model(Lobby))!, from = yield* tickOf
        if (i % 11 === 5) {
          yield* story.click(Runner, Pad.Jump, me)
          jumps++
        }
        yield* story.tick()
        const to = yield* tickOf, { MoveX, MoveY } = turned(1, -1, yaw)
        for (let tick = from + 1; tick <= to; tick++) expected.set(tick, [MoveX, MoveY].map(stepped))
        guessed.set(to, (yield* story.model(Runner, rival))!.path[to - 1]!)
        steps.add(to - from)
        // The clock of the room runs slow and then fast, and the rival keeps turning round.
        yield* beat(i % 6 === 0 ? i < 90 ? 0 : 2 : 1, running(i % 9 < 4 ? 1 : -1))
      }
      yield* play(20)

      const ran = host.session.model(Runner, me)!, chased = host.session.model(Runner, rival)!
      // The page predicted no tick, one tick and two ticks at a time, and it predicted some of them wrong.
      expect([...steps].sort()).toEqual([0, 1, 2])
      expect([...guessed].filter(([tick, guess]) => String(chased.path[tick - 1]) !== String(guess)).length).toBeGreaterThan(5)
      expect(expected.size).toBeGreaterThan(150)
      expect(new Set([...expected.values()].map(String)).size).toBeGreaterThan(100)
      expect([...expected].filter(([tick, vector]) => String(ran.path[tick - 1]) !== String(vector))).toEqual([])
      expect(ran.jumps).toBe(jumps)

      // The recording holds what was sent, so a replay needs no camera.
      const replayed = (yield* Replay.run(FieldLogic, (yield* story.recording(Field))!)).model(Runner, me)!
      expect(replayed.path.length).toBeGreaterThan(150)
      expect(replayed.path).toEqual(ran.path.slice(0, replayed.path.length))
      expect(replayed.jumps).toBe(jumps)
    })))

  it("shows the newest prediction after several ticks without a paint", () =>
    inRoom(match, lobby, ({ story }) => Effect.gen(function*() {
      const before = (yield* story.view(Field))!.tick
      yield* story.hold(0, Pad.MoveX, 1)
      yield* story.tick(3)
      const { tick, model, confirmed } = (yield* story.view(Runner, me))!
      const [now, agreed] = [model, confirmed!.model] as { readonly path: readonly (readonly number[])[] }[]
      expect(tick).toBeGreaterThan(before + 1)
      expect(now!.path.length).toBe(tick)
      expect(now!.path.at(-1)).toEqual([1, 0])
      expect(agreed!.path.at(-1)).toEqual([0, 0])
    })))

  it("keeps its connection and gets a centred stick while another scene stands in its place", () =>
    inRoom(match, lobby, ({ story, host, play, links }) => Effect.gen(function*() {
      yield* story.hold(0, Pad.MoveX, 1)
      yield* play(10)
      for (let i = 0; i < 2; i++) {
        yield* story.click(Lobby, Camera.Map)
        yield* play(10)
      }
      yield* play(10)
      expect(changes(host.session.model(Runner, me)!.path.map(String))).toEqual(["0,0", "1,0", "0,0", "1,0"])
      expect(links()).toEqual({ joined: 1, left: 0 })
    })))

  it("never gets a press that closed a menu, not even late on a tick it skipped", () => {
    class Closed extends Message.make("Closed") {}
    const Menu = Scene.local({ name: "Menu", captures: "all", input: { Jump: Pad.Jump }, emits: [Closed] })
    const MenuLogic = Menu.logic({ on: { Jump: $ => $.emit(new Closed()) } })
    const Title = Scene.local({ name: "Title", model: Schema.Struct({ open: Schema.Boolean }) })
    const TitleLogic = Title.logic({
      uses: [Scene.optional(Menu)],
      init: () => ({ open: true }),
      children: ({ model }) => ({ field: match, menu: model.open && Scene.child(MenuLogic) }),
      on: { Menu: { Closed: $ => $.set({ open: false }) } }
    })
    const View = Browser.scene(TitleLogic).make({ view: h => h.p.children("title") })
    return inRoom(match, Story.run(View, { actions: [Pad] }), ({ story, host, play }) => Effect.gen(function*() {
      const tickOf = Effect.map(story.view(Field), at => at!.tick)
      const jumps = () => host.session.model(Runner, me)!.jumps
      // The room stands still, so the page gets as far ahead as it wants to be and takes no more ticks.
      yield* story.tick(6)
      const before = yield* tickOf
      yield* story.press(0, Pad.Jump)
      yield* story.tick()
      expect([yield* tickOf, (yield* story.model(Title))!.open]).toEqual([before, false])
      yield* play(20)
      expect(jumps()).toBe(0)
      yield* story.press(0, Pad.Jump)
      yield* play(20)
      expect(jumps()).toBe(1)
    }))
  })

  it("may be told where the player looks, on an axis that no device moves", () => {
    // The game aims, so every machine has to know the direction. The simulation turns by it.
    const Gun = Input.actions("Range", { Look: Input.axis([], { steps: 32_767 }), Fire: Input.button([Input.key("Space")]) })
    const Range = Scene.simulation({
      name: "Range", input: Gun, model: Schema.Struct({ faced: Schema.Array(Schema.Finite), shots: Schema.Array(Schema.Finite) })
    })
    const RangeLogic = Range.logic({
      init: () => ({ faced: [], shots: [] }),
      on: { Fire: $ => $.evolve({ shots: shots => [...shots, $.input.Look * Math.PI] }) },
      step: $ => $.evolve({ faced: faced => [...faced, $.input.Look * Math.PI] })
    })
    const wrapped = (yaw: number) => Math.atan2(Math.sin(yaw), Math.cos(yaw))
    const Hunter = Scene.local({ name: "Hunter", input: { Turn: Camera.Turn }, model: Schema.Struct({ yaw: Schema.Finite }) })
    const HunterLogic = Hunter.logic({
      init: () => ({ yaw: 0 }),
      children: ({ model }) => ({
        range: Session.online(RangeLogic, {
          room: "room", seats: 2, input: Input.map(Gun, () => ({ Look: wrapped(model.yaw) / Math.PI }))
        })
      }),
      step: $ => $.evolve({ yaw: yaw => yaw + $.input.Turn * 0.4 })
    })
    const View = Browser.scene(HunterLogic).make({ view: h => h.p.children("range") })
    return inRoom(
      Session.online(RangeLogic, { room: "room", seats: 2 }), Story.run(View, { actions: [Gun, Camera] }),
      ({ story, host, play }) => Effect.gen(function*() {
        const tickOf = Effect.map(story.view(Range), at => at!.tick)
        const expected = new Map<number, number>()
        let fired = Number.NaN
        yield* story.hold(0, Camera.Turn, 0.5)
        for (let i = 0; i < 40; i++) {
          const yaw = wrapped((yield* story.model(Hunter))!.yaw), from = yield* tickOf
          if (i === 25) {
            yield* story.click(Range, Gun.Fire)
            fired = yaw
          }
          yield* play(1)
          for (let tick = from + 1, to = yield* tickOf; tick <= to; tick++) expected.set(tick, yaw)
        }
        yield* play(15)
        const { faced, shots } = host.session.model(Range)!
        const off = (a: number, b: number) => Math.abs(wrapped(a - b))
        expect(expected.size).toBeGreaterThan(30)
        expect(Math.max(...[...expected].map(([tick, yaw]) => off(faced[tick - 1]!, yaw)))).toBeLessThan(1e-4)
        // It went all the way round.
        expect(Math.min(...expected.values())).toBeLessThan(-3)
        expect(Math.max(...expected.values())).toBeGreaterThan(3)
        expect(shots.length).toBe(1)
        expect(off(shots[0]!, fired)).toBeLessThan(1e-4)
      })
    )
  })

  it("counts every notch of a mapped wheel once, on the ticks it skips and on the ticks it doubles", () => {
    // Only the wheel moves to the side, and it moves both axes. The map drifts to the right by itself.
    const Drift = Scene.local({ name: "Drift" })
    const DriftLogic = Drift.logic({
      children: () => ({
        field: Session.online(FieldLogic, {
          room: "room", seats: 2, input: Input.map(Pad, ({ PanX }) => ({ PanX: PanX / 2 + 0.25, PanY: PanX / -2 }))
        })
      })
    })
    const View = Browser.scene(DriftLogic).make({ view: h => h.p.children("map") })
    return inRoom(match, Story.run(View, { actions: [Pad] }), ({ story, host, beat, play }) => Effect.gen(function*() {
      const start = (yield* story.view(Field))!.tick
      let notches = 0
      for (let i = 0; i < 120; i++) {
        const notch = i % 5 === 0
        yield* story.hold(0, Pad.PanX, notch ? 1 : 0)
        yield* story.tick()
        notches += Number(notch)
        yield* beat(i % 6 === 0 ? i < 60 ? 0 : 2 : 1)
      }
      yield* play(15)
      const pan = host.session.model(Runner, me)!.pan.slice(start).map(String)
      expect(new Set(pan)).toEqual(new Set(["0.25,0", "0.75,-0.5"]))
      expect(pan.filter(at => at === "0.75,-0.5").length).toBe(notches)
    }))
  })
})

describe("a session of this machine", () => {
  const pages = (input: Parameters<typeof Input.map<typeof Pad>>[1]) => {
    const Couch = Scene.local({ name: "Couch" })
    const CouchLogic = Couch.logic({
      children: () => ({ field: Session.local(FieldLogic, { seats: 2, input: Input.map(Pad, input) }) })
    })
    const View = Browser.scene(CouchLogic).make({ view: h => h.div(h.children.field(FieldView)) })
    return Story.run(View, { actions: [Pad], seats: 2 })
  }

  it("is sent each seat's frame as the tree maps it, held to the range of its axes", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const story = yield* pages(({ MoveX, Jump }, seat) =>
        seat === 0 ? {} : { MoveY: MoveX * -9, ...(Jump && { MoveX: 0 }) })
      yield* story.hold(0, Pad.MoveX, 1)
      yield* story.hold(1, Pad.MoveX, 1)
      yield* story.tick(2)
      const last = (key: Player.Id) => Effect.map(story.model(Runner, key), at => ({ at: at!.path.at(-1), jumps: at!.jumps }))
      expect(yield* last(me)).toEqual({ at: [1, 0], jumps: 0 })
      // An axis it leaves out stays as it was, and one it sends too far stops at the end.
      expect(yield* last(rival)).toEqual({ at: [1, -1], jumps: 0 })
      // It may read a button. The press itself goes on as it came.
      yield* story.hold(1, Pad.Jump, true)
      yield* story.tick()
      expect(yield* last(rival)).toEqual({ at: [0, -1], jumps: 1 })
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
      expect(failure).toMatchObject({ _tag: "TickFailed", tick: 3, cause: new Error("no camera") })
    }))))

  it("refuses to be sent anything but axes this way", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const story = yield* pages(() => ({ Jump: 1 }) as {})
      const failure = yield* Effect.flip(story.tick())
      expect(String(failure.cause)).toContain("Field.Jump is not an axis. Only an axis can be mapped")
    }))))
})
