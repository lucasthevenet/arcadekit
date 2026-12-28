/**
 * An agent in the page itself, through WebMCP: the clock that it shares with the panel, and what it leaves behind. What
 * it reads is checked in `packages/devtools/test/agent.test.ts`.
 */
import { expect, it, vi } from "@effect/vitest"
import { Effect, Exit, Layer, Scope } from "effect"
import { KeyValueStore } from "effect/persistence"
import { Input, Node, Session } from "arcadekit"
import { Browser } from "arcadekit/browser"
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
  yield* until(() => expect(at("#tick").textContent).toContain("Tick " + tick))
  expect(at("#status").textContent).toMatch(/Paused/i)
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
