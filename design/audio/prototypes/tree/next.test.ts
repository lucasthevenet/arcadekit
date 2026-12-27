import { Effect, Layer, Schema } from "effect"
import { expect, it } from "vitest"
import { Input, Message, Mode, Node, Node2D, Node3D, Player, Session } from "arcadekit"
import { Browser, Draw2D } from "arcadekit/browser"
import { Quat, Vec3 } from "arcadekit/math"
import { Draw3D } from "@arcadekit/three"
import { Story } from "arcadekit/testing"
import * as Next from "../dist/audio/next.js"
import { inRoom, pressing } from "./page-room.ts"
import { many } from "./hosting.ts"

const stage = (space: unknown) => ({ stage: { space }, draw: {}, open: () => Effect.die("This test draws nothing") }) as never
const dry = Layer.merge(Layer.succeed(Draw2D.Renderer2D, stage(Node2D.space)), Layer.succeed(Draw3D.Renderer3D, stage(Node3D.space)))
const run = <A>(test: Effect.Effect<A, any, any>, told: Next.Told[], late?: Record<string, number>) =>
  Effect.runPromise(Effect.scoped(test).pipe(Effect.provide([dry, Next.device(told, late)])) as Effect.Effect<A>)

class Taken extends Message.make("Taken", { by: Schema.String }) {}
const Pad = Input.actions("Arena", { Grab: Input.button() })
class Arena extends Node.Service<Arena>()("Arena", {
  make: Effect.gen(function*() {
    const owner = yield* Node.state<string | null>(null), taken = yield* Node.signal<string>()
    yield* Node.connect(Player.anyone.pressed(Pad.Grab), Effect.fnUntraced(function*({ by }) {
      if ((yield* owner.get) !== null) return
      yield* owner.set(by)
      yield* taken.emit(by)
      yield* Node.announce(new Taken({ by }))
    }))
    return { owner: owner.get, taken }
  })
}) {}
const arena = many(Node.simulation(Arena, { input: [Pad], emits: [Taken] }), { room: "room", seats: 2 })

it("plays once for what a room confirms, and never for a guess that was taken back", async () => {
  const told: Next.Told[] = [], guesses: string[] = [], heard: string[] = []
  class View extends Node.Service<View>()("View", {
    make: ({ taken }: Node.Observed<typeof Arena>) => Node.connect(taken, by => Effect.sync(() => void guesses.push(by)))
  }) {}
  class Page extends Node.Service<Page>()("Page", {
    make: Effect.gen(function*() {
      const match = yield* Session.add("Arena", arena.game, { at: Session.room("room") })
      const ding = yield* Next.Sound.add("Ding", { clip: "ding" })
      yield* Node.follow(Arena, View, { in: match })
      yield* Node.connect(match.heard(Taken), ({ by }) => { heard.push(by); return ding.play() })
    })
  }) {}
  const page = Story.run(Browser.node(Page, h => h.div())).pipe(
    Effect.provide([Input.layer(Input.bind(Pad, { Grab: [Input.key("KeyE")] })), Next.device(told)]))
  await inRoom(arena, page as never, ({ story, beat }: any) => Effect.gen(function*() {
    yield* story.hold(0, Pad.Grab, true)
    for (let i = 0; i < 30; i++) {
      yield* story.tick()
      yield* beat(1, i === 0 ? pressing(Pad.Grab) : Input.neutral)
    }
  }) as never)
  // The page first guessed that player 0 took it. The room says that it was player 1.
  expect(guesses[0]).toBe("0")
  expect(heard).toEqual(["1"])
  expect(told.map(({ _tag, node }) => `${_tag} ${node}`)).toEqual(["Start Page/Ding"])
})

class Drone extends Node.Service<Drone>()("Drone", {
  make: Effect.gen(function*() {
    const place = yield* Node2D.place({ x: -300, y: 0 })
    yield* Node.process(place.update(at => ({ ...at, x: at.x + 100 })))
  })
}) {}
it("follows a node of the game as heard from the camera, with no call and nothing drawn", async () => {
  const told: Next.Told[] = []
  class DroneView extends Node.Service<DroneView>()("DroneView", {
    make: (_: Node.Observed<typeof Drone>) => Next.Layers.add("Hum", { layers: { hum: { clip: "hum" } }, reach: 1000 })
  }) {}
  class Page extends Node.Service<Page>()("Page", {
    make: Effect.gen(function*() {
      yield* Node.follow(Drone, DroneView, { in: yield* Session.add("Drone", Node.simulation(Drone)) })
      yield* Draw2D.Camera.add("Camera", {})
    })
  }) {}
  await run(Effect.flatMap(Story.run(Browser.node(Page, h => h.div())), story => story.tick(8)), told)
  const heard = told.filter(one => one._tag !== "Stop").map(one => one._tag === "Stop" ? [] : [+one.gain.toFixed(2), +one.pan.toFixed(2)])
  expect(heard.length).toBeGreaterThan(5)
  for (const [gain, pan] of heard) expect(gain).toBeCloseTo(1 - Math.abs(pan!), 6)
  const pans = heard.map(([, pan]) => pan!)
  expect(pans).toEqual([...pans].sort((a, b) => a - b))
  expect(pans[0]).toBeLessThan(0)
  expect(pans.at(-1)).toBeGreaterThan(0)
  console.log("gain, pan of each tick:", JSON.stringify(heard))
})

it("turns with a camera in space, and a node that listens goes before the camera", async () => {
  const all: Next.Told[] = []
  class Eye extends Node.Service<Eye>()("Eye", {
    make: Effect.gen(function*() {
      const turn = yield* Node.state(0)
      yield* Node.process(turn.update(n => n + 1))
      yield* Node3D.bind(Effect.map(turn.get, n => ({ x: 0, y: 0, z: 0, rotation: Quat.fromAxisAngle(Vec3.make(0, 1, 0), n * Math.PI / 4) })))
      yield* Draw3D.Camera.add("Camera", {})
    })
  }) {}
  class Bell extends Node.Service<Bell>()("Bell", {
    make: Effect.gen(function*() {
      yield* Node3D.bind(Effect.succeed({ x: 10, y: 0, z: 0 }))
      yield* Next.Layers.add("Ring", { layers: { ring: { clip: "ring" } }, reach: 40 })
    })
  }) {}
  class Page extends Node.Service<Page>()("Page", { make: Effect.andThen(Eye.add("Eye"), Bell.add("Bell")) }) {}
  await run(Effect.flatMap(Story.run(Browser.node(Page, h => h.div())), story => story.tick(5)), all)
  const told = all.filter(one => one._tag !== "Stop")
  expect(told.map(one => one._tag === "Stop" ? 9 : +one.pan.toFixed(2))).toEqual([0.49, 0, -0.49, -0.7, -0.49])
  expect(new Set(told.map(one => one._tag === "Stop" ? 9 : one.gain))).toEqual(new Set([0.75]))

  const near: Next.Told[] = []
  class Ears extends Node.Service<Ears>()("Ears", { make: Effect.andThen(Node3D.bind(Effect.succeed({ x: 10, y: 0, z: 0 })), Next.listen) }) {}
  class Two extends Node.Service<Two>()("Two", { make: Effect.andThen(Page.add("Page"), Ears.add("Ears")) }) {}
  await run(Effect.flatMap(Story.run(Browser.node(Two, h => h.div())), story => story.tick(2)), near)
  expect(near.filter(one => one._tag !== "Stop")).toMatchObject([{ _tag: "Start", gain: 1, pan: 0 }])
})

it("starts layers in one group, joins a late one in step, holds a bus for as long as a mode, and stands still", async () => {
  const told: Next.Told[] = []
  class Page extends Node.Service<Page>()("Page", {
    make: Effect.gen(function*() {
      const chased = yield* Node.state(false), playing = yield* Node.state(true)
      yield* Next.Layers.add("Music", {
        bus: "music", playing: playing.get,
        layers: { calm: { clip: "calm" }, drums: { clip: "drums" }, chase: { clip: "chase", gain: Effect.map(chased.get, Number) } }
      })
      const screen = yield* Mode.make<{ play: void; menu: void }>()("Screen", "play", () => ({ play: Effect.void, menu: Next.hold("music", 0.5) }))
      return { screen, chase: chased.set(true), play: (on: boolean) => playing.set(on) }
    })
  }) {}
  const since = (from: number) => told.slice(from).map(({ tick: _, ...one }) => one)
  await run(Effect.gen(function*() {
    const story = yield* Story.run(Browser.node(Page, h => h.div()))
    yield* story.tick(3)
    expect(told).toMatchObject([{ node: "Page/Music/calm", group: 1, offset: 0 }, { node: "Page/Music/drums", group: 1, offset: 0 }])
    let at = told.length
    yield* story.tick(3)
    expect(since(at)).toMatchObject([{ _tag: "Start", node: "Page/Music/chase", gain: 0 }])
    const chase = told[at]!
    expect(chase).toMatchObject({ offset: chase.tick - told[0]!.tick })
    at = told.length
    yield* story.click(Page, page => page.chase)
    yield* story.tick()
    expect(since(at)).toEqual([{ _tag: "Set", node: "Page/Music/chase", gain: 1, pan: 0 }])
    at = told.length
    yield* story.click(Page, page => page.screen.go("menu"))
    yield* story.tick(2)
    expect(since(at).map(one => one._tag === "Set" && one.gain)).toEqual([0.5, 0.5, 0.5])
    yield* story.click(Page, page => page.screen.go("play"))
    yield* story.tick(2)
    expect(since(at).slice(3).map(one => one._tag === "Set" && one.gain)).toEqual([1, 1, 1])
    at = told.length
    yield* story.click(Page, page => page.play(false))
    yield* story.tick(10)
    yield* story.click(Page, page => page.play(true))
    yield* story.tick(2)
    const again = since(at).filter(one => one._tag === "Start")
    expect(new Set(again.map(one => `${one.group}/${one.offset}`)).size).toBe(1)
    expect(since(at).filter(one => one._tag === "Stop")).toHaveLength(3)
    at = told.length
  }), told, { chase: 5 })
  // The page is gone, and so are its sounds.
  expect(told.slice(-3).map(one => one._tag)).toEqual(["Stop", "Stop", "Stop"])
})
