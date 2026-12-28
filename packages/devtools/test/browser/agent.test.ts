/**
 * An agent in the page itself, through WebMCP: the clock that it shares with the panel, and what it leaves behind. What
 * it reads is checked in `packages/devtools/test/agent.test.ts`.
 */
import { expect, it, vi } from "@effect/vitest"
import { Context, Effect, Exit, Fiber, Layer, Schema, Scope } from "effect"
import { KeyValueStore } from "effect/persistence"
import { Input, Message, Node, Session } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Replay } from "arcadekit/replay"
import { DevTools, DevToolsHeadless } from "@arcadekit/devtools"

class Lamp extends Node.Service<Lamp>()("Lamp", {
  make: () => Effect.gen(function*() {
    const age = yield* Node.state(0)
    yield* Node.process(age.update(n => n + 1))
  })
}) {}
class Street extends Node.Service<Street>()("Street", {
  make: Effect.fnUntraced(function*() {
    yield* Session.add("Match", Node.simulation(Lamp))
    yield* Node.process(Effect.void)
  })
}) {}
const StreetView = Browser.node(Street, h => h.p("Street"))

const Pad = Input.actions("Pad", { Steer: Input.axis({ steps: 4 }), Jump: Input.button(), Aim: Input.vector() })
const PadKeys = Input.bind(Pad, { Steer: [Input.keys("KeyA", "KeyD")], Jump: [Input.key("Space")], Aim: { x: [], y: [] } })
class Say extends Message.player("Kart.Say", { text: Schema.String, loud: Schema.optionalKey(Schema.Boolean) }) {}

/** Writes down what each tick heard. It breaks when somebody says so. */
class Kart extends Node.Service<Kart>()("Kart", {
  make: () => Effect.gen(function*() {
    const heard = yield* Node.state<readonly string[]>([])
    const note = (what: string) => heard.update(all => [...all, what])
    yield* Node.connect(Input.pressed(Pad.Jump), () => note("jump"))
    yield* Node.connect(Node.told(Say), ({ text }) => text === "break" ? Effect.die(new Error("said so")) : note(text))
    yield* Node.process(Effect.flatMap(Input.read(Pad), ({ Aim, Jump, Steer }) =>
      Steer || Jump || Aim.x || Aim.y ? note([Steer, Jump ? "down" : "up", Aim.x, Aim.y].join(" ")) : Effect.void))
    return { heard: heard.get }
  })
}) {}
const RaceGame = Node.simulation(Kart, { input: [Pad], accepts: [Say], players: 1 })
class Track extends Node.Service<Track>()("Track", {
  make: Effect.fnUntraced(function*() {
    yield* Session.add("Race", RaceGame)
    yield* Node.process(Effect.void)
  })
}) {}
const TrackView = Browser.node(Track, h => h.p("Track"))

const Keys = Input.bind(Input.actions("Probe", { Send: Input.button() }), { Send: [Input.key("KeyS")] })
const base = [Layer.provide(Input.layerStore({ key: "agent" }), KeyValueStore.layerMemory), Input.layer(Keys)] as const

interface Offered {
  readonly name: string
  readonly inputSchema: object
  readonly annotations: { readonly readOnlyHint: boolean }
  readonly execute: (input: unknown, client?: { readonly signal?: AbortSignal }) => Promise<any>
}

/** A browser that lets a page offer tools. */
const browser = Effect.acquireRelease(Effect.sync(() => {
  const tools = new Map<string, Offered>()
  Object.defineProperty(document, "modelContext", {
    configurable: true,
    value: {
      registerTool(tool: Offered, { signal }: { readonly signal: AbortSignal }) {
        tools.set(tool.name, tool)
        signal.addEventListener("abort", () => tools.delete(tool.name))
      }
    }
  })
  return { tools, call: (name: string, input: object = {}) => Effect.promise(() => tools.get("arcadekit_" + name)!.execute(input)) }
}), () => Effect.sync(() => { delete (document as { modelContext?: unknown }).modelContext }))

const element = Effect.acquireRelease(Effect.sync(() => document.body.appendChild(document.createElement("div"))),
  it => Effect.sync(() => it.remove()))
const until = (check: () => void) => Effect.promise(() => vi.waitFor(check, { timeout: 5000, interval: 10 }))
const panels = () => [...document.querySelectorAll<HTMLIFrameElement>("iframe[data-arcadekit-inspector]")]
const at = (selector: string) => panels()[0]!.contentDocument!.querySelector<HTMLElement>(selector)!

it.live("offers its tools for as long as the panel is there", () => Effect.gen(function*() {
  const { tools } = yield* browser, scope = yield* Scope.make()
  yield* Layer.buildWithScope(DevTools.layer({ server: false }), scope)
  expect([...tools.keys()]).toContain("arcadekit_list_games")
  expect([...tools.keys()]).not.toContain("arcadekit_save_file")
  expect(tools.get("arcadekit_get_node")).toMatchObject({ annotations: { readOnlyHint: true }, inputSchema: { type: "object" } })
  expect(tools.get("arcadekit_pause")!.annotations.readOnlyHint).toBe(false)
  yield* Scope.close(scope, Exit.void)
  expect(tools.size).toBe(0)
}))

it.live("offers none when it is told not to", () => Effect.gen(function*() {
  const { tools } = yield* browser
  yield* Layer.build(DevTools.layer({ server: false, webMcp: false }))
  expect(tools.size).toBe(0)
}))

it.live("pauses, steps and resumes the page that the panel shows", () => Effect.gen(function*() {
  const { call } = yield* browser
  yield* Effect.forkScoped(Browser.run(StreetView, yield* element).pipe(
    Effect.provide([...base, DevTools.layer({ server: false, open: true })]), Effect.scoped))
  yield* until(() => expect(panels()).toHaveLength(1))
  expect(yield* call("wait", { tick: 5 })).toMatchObject({ met: true })
  const { tick } = yield* call("pause")
  // The panel may have drawn this tick already, while it was live.
  yield* until(() => expect(at("#status").textContent).toMatch(/Paused/i))
  expect(at("#tick").textContent).toContain("Tick " + tick)
  expect(yield* call("list_games")).toMatchObject([{ game: "Street", paused: true, at: tick, matches: [{ path: "Page/Street/Match" }] }])
  expect((yield* call("wait", { tick: tick + 1 })).error).toContain("Call step or resume")

  // A person who puts the panel away does not take the pause from the agent.
  at("#close").click()
  yield* Effect.sleep(150)
  expect(yield* call("list_games")).toMatchObject([{ paused: true }])
  yield* until(() => expect(at("#launch").textContent).toBe("Paused"))

  expect(yield* call("step", { ticks: 20 })).toEqual({ game: "Street", paused: true, ran: 20, tick: tick + 20 })
  expect(yield* call("list_games")).toMatchObject([{ paused: true, tick: tick + 20 }])
  // The match goes back to an earlier tick, and stands there.
  expect(yield* call("pause", { tick: tick + 3 })).toMatchObject({ tick: tick + 3 })
  const age = (node: { readonly state: object }) => Object.values(node.state)[0]
  const then = yield* call("get_node", { match: "Page/Street/Match", node: "Lamp" })
  expect(then.tick).toBe(tick + 3)
  expect(age(yield* call("get_node", { match: "Page/Street/Match", node: "Lamp", tick: tick + 20 }))).toBe(age(then) + 17)

  expect(yield* call("resume")).toMatchObject({ paused: false })
  expect(yield* call("wait", { tick: tick + 25 })).toMatchObject({ met: true })
}))

it.live("reads a page that is gone, and an error that nobody caught", () => Effect.gen(function*() {
  const { call } = yield* browser
  const tools = yield* Layer.build(DevToolsHeadless.layer({ server: false }))
  yield* Effect.gen(function*() {
    yield* Effect.forkScoped(Browser.run(StreetView, yield* element))
    yield* until(() => expect(document.body.textContent).toContain("Street"))
    yield* call("wait", { tick: 5 })
  }).pipe(Effect.provide([...base]), Effect.provide(tools), Effect.scoped)
  expect(panels()).toHaveLength(0)
  expect(yield* call("list_games")).toMatchObject([{ game: "Street", ended: {}, matches: [{ path: "Page/Street/Match" }] }])
  expect(yield* call("get_node", { match: "Page/Street/Match", node: "Lamp", tick: 2 })).toMatchObject({ type: "Lamp", tick: 2 })
  expect((yield* call("list_nodes")).error).toContain("Page/Street/Match")
  window.dispatchEvent(new ErrorEvent("error", { error: new Error("lost"), message: "lost" }))
  expect(yield* call("read_logs")).toMatchObject({ rows: [{ level: "Error", message: "Uncaught error: lost" }] })
}))

it.live("gives way when the program brings a panel of its own", () => Effect.gen(function*() {
  const { call } = yield* browser
  DevTools.attach({ server: false })
  expect(panels()).toHaveLength(1)
  yield* Effect.scoped(Effect.gen(function*() {
    // The program knows of no tools, and is read all the same.
    yield* Effect.forkScoped(Browser.run(StreetView, yield* element))
    yield* until(() => expect(document.body.textContent).toContain("Street"))
    expect(yield* call("list_games")).toMatchObject([{ game: "Street" }])
  })).pipe(Effect.provide([...base]))
  yield* Effect.scoped(Effect.gen(function*() {
    yield* Layer.build(DevTools.layer({ server: false }))
    yield* until(() => expect(panels()).toHaveLength(1))
    expect(yield* call("list_games")).toEqual([])
  }))
  yield* until(() => expect(panels()).toHaveLength(0))
}))

/** A track that an agent may play, which stands still, and what the kart heard so far. */
const track = Effect.gen(function*() {
  const { call } = yield* browser
  const tools = yield* Layer.build(DevTools.layer({ server: false, webMcp: { input: true } }))
  const page = yield* Effect.forkScoped(Browser.run(TrackView, yield* element, { record: true }).pipe(
    Effect.provide([base[0], Input.layer(PadKeys)]), Effect.provide(tools), Effect.scoped))
  yield* until(() => expect(document.body.textContent).toContain("Track"))
  yield* call("wait", { tick: 3 })
  const { tick } = yield* call("pause")
  const heard = Effect.map(call("get_node", { match: "Page/Track/Race", node: "Kart" }), ({ state }) => state.heard ?? Object.values(state)[0])
  return { call, heard, page, tick: tick as number, tools }
})

it.live("plays only when the options say so", () => Effect.gen(function*() {
  const { tools } = yield* browser
  yield* Effect.scoped(Layer.build(DevTools.layer({ server: false })))
  yield* Layer.build(DevTools.layer({ server: false }))
  expect([...tools.keys()].filter(name => /play|actions/.test(name))).toEqual([])
}))

it.live("lists what a person can do", () => Effect.gen(function*() {
  const { call } = yield* track
  const { actions, messages, seats } = yield* call("list_actions")
  expect(seats).toBe(1)
  expect(actions).toEqual([{ action: "Pad.Steer", kind: "axis" }, { action: "Pad.Jump", kind: "button" }, { action: "Pad.Aim", kind: "vector" }])
  expect(messages).toMatchObject([{ match: "Page/Track/Race", message: "Kart.Say" }])
  expect(messages[0].data).toEqual({ schema: {
    type: "object", properties: { text: { type: "string" }, loud: { type: "boolean" } }, required: ["text"], additionalProperties: false
  } })
}))

it.live("plays each step for exactly its ticks, and stands still again", () => Effect.gen(function*() {
  const { call, heard, tick } = yield* track
  expect(yield* call("play", {
    steps: [
      { ticks: 2, hold: { "Pad.Steer": 0.3 } },
      { hold: { "Pad.Steer": -1, "Pad.Jump": true } },
      { hold: { "Pad.Jump": true }, send: [{ message: "Kart.Say", data: { text: "hi" } }] },
      { ticks: 3 },
      { hold: { "Pad.Jump": true, "Pad.Aim": { x: 0, y: 1 } } },
      { ticks: 4 }
    ]
  })).toEqual({ game: "Track", paused: true, ran: 12, from: tick + 1, tick: tick + 12 })
  // The axis has four steps. A button that two steps hold is pressed once.
  expect(yield* heard).toEqual(["0.25 up 0 0", "0.25 up 0 0", "jump", "-1 down 0 0", "hi", "0 down 0 0", "jump", "0 down 0 1"])
  const { rows } = yield* call("list_activity", { from: tick + 1, kind: "Input" })
  expect(rows.map((row: { readonly tick: number; readonly name: string }) => [row.tick - tick, row.name]))
    .toEqual(expect.arrayContaining([[3, "Pad.Jump"], [4, "Kart.Say"], [8, "Pad.Jump"]]))
}))

it.live("plays on beside the keys of a person, also when the window loses the focus", () => Effect.gen(function*() {
  const { call, heard } = yield* track
  yield* call("resume")
  const playing = yield* Effect.forkChild(call("play", { steps: [{ ticks: 40, hold: { "Pad.Jump": true } }] }))
  yield* Effect.sleep(150)
  document.dispatchEvent(new KeyboardEvent("keydown", { code: "KeyD" }))
  yield* Effect.sleep(100)
  window.dispatchEvent(new Event("blur"))
  expect(yield* Fiber.join(playing)).toMatchObject({ paused: false, ran: 40 })
  yield* call("pause")
  const all: readonly string[] = yield* heard
  expect(all.filter(it => it === "jump")).toHaveLength(1)
  expect(all.filter(it => it.includes("down"))).toHaveLength(40)
  expect(all).toContain("1 down 0 0")
  expect(all.at(-1)).toBe("0 down 0 0")
}))

it.live("leaves a recording that plays the same again", () => Effect.gen(function*() {
  const { call, heard, tools } = yield* track
  yield* call("play", {
    steps: [{ ticks: 3, hold: { "Pad.Steer": 1, "Pad.Jump": true } }, { send: [{ message: "Kart.Say", data: { text: "hi" } }] }, { ticks: 70 }]
  })
  const recording = yield* Replay.decode(Replay.encode(yield* Context.get(tools, DevTools.DevTools).recording))
  const end = yield* Replay.verify(RaceGame, recording)
  const all = end.read(kart => kart.heard)
  expect(all).toEqual(["jump", "1 down 0 0", "1 down 0 0", "1 down 0 0", "hi"])
  expect(all).toEqual(yield* heard)
}))

it.live("moves nothing when one of the steps is wrong", () => Effect.gen(function*() {
  const { call, heard, tick } = yield* track
  const wrong = (step: object, seat = 0) =>
    Effect.map(call("play", { seat, steps: [{ hold: { "Pad.Jump": true } }, step] }), ({ error }) => error)
  expect(yield* wrong({ hold: { "Pad.Fly": true } })).toContain("There is \"Pad.Steer\", \"Pad.Jump\", \"Pad.Aim\"")
  expect(yield* wrong({ hold: { "Pad.Jump": 1 } })).toBe("Pad.Jump is a button. Hold it with true.")
  expect(yield* wrong({ hold: { "Pad.Steer": 2 } })).toBe("Pad.Steer goes from -1 to 1, and not to 2.")
  expect(yield* wrong({ hold: { "Pad.Aim": 1 } })).toContain("is a vector")
  expect(yield* wrong({ send: [{ message: "Kart.Say", data: { text: 1 } }] })).toContain("does not fit Kart.Say")
  expect(yield* wrong({ send: [{ message: "Kart.Say", data: { text: "a", laud: true } }] })).toContain("laud")
  expect(yield* wrong({ send: [{ message: "Kart.Shout" }] })).toContain("There is \"Kart.Say\"")
  expect(yield* wrong({ ticks: 600 })).toContain("601 ticks")
  expect(yield* wrong({}, 1)).toContain("There is no seat 1")
  expect(yield* heard).toEqual([])
  expect(yield* call("list_games")).toMatchObject([{ tick, paused: true }])
}))

it.live("says what it broke", () => Effect.gen(function*() {
  const { call, page } = yield* track
  const { error } = yield* call("play", { steps: [{ send: [{ message: "Kart.Say", data: { text: "break" } }] }, { ticks: 60 }] })
  expect(error).toContain("said so")
  yield* Effect.exit(Fiber.join(page))
}))
