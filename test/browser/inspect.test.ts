/**
 * The kernel inspector in a real browser: what it mounts, what it refuses, and what it leaves behind.
 *
 * The panel's own behaviour over a whole page is checked end to end in `test/inspect.e2e.mjs`. These are the edges a
 * page can hit: two tools on one tree, a stop that releases the clock, and a tick that costs nothing once nobody
 * watches. The old inspector's browser suite is `test/inspector.browser.ts`, which drives the old runtime.
 */
import { expect, it, vi } from "@effect/vitest"
import { Effect, Layer, Schema } from "effect"
import { KeyValueStore } from "effect/persistence"
import { Actions, Scene, Session } from "arcadekit"
import { Screen } from "arcadekit/browser"
import { Inspect, Profile } from "arcadekit/inspector"
import { Couriers, CouriersLogic, Dispatch } from "../../examples/couriers/couriers.ts"

const Pad = Actions.actions("probe", { send: Actions.button([Actions.key("KeyS")]) })

const Depot = Scene.local({ name: "Depot", model: Schema.Struct({ sent: Schema.Int }), input: Pad })
const DepotLogic = Depot.logic({
  uses: [Scene.optional(Couriers)],
  children: () => ({ route: Session.local(CouriersLogic, { props: { distance: 12 }, seats: 1 }) }),
  init: () => ({ sent: 0 }),
  press: {
    send: $ => $.evolve({ sent: n => n + 1 }).send(Couriers, new Dispatch({ parcel: "p", speed: 2 }))
  }
})
const DepotView = Screen.scene(DepotLogic).make({
  view: (h, model) => h.p.attrs({ class: "depot" }).children(String(model.sent))
})

const memory = Layer.provide(Actions.layerBindings({ key: "probe" }), KeyValueStore.layerMemory)

const mount = Effect.acquireRelease(
  Effect.sync(() => {
    const element = document.createElement("div")
    document.body.append(element)
    return element
  }),
  element => Effect.sync(() => element.remove())
)

const until = (check: () => void) => Effect.promise(() => vi.waitFor(check, { timeout: 5000, interval: 10 }))

it.live("mounts one panel over a tree and takes it away again", () =>
  Effect.gen(function*() {
    const element = yield* mount
    const handle = yield* Screen.attach(DepotView, element, { actions: [Pad] })
    const panel = yield* Inspect.mount(handle, { open: true })
    const frame = document.querySelector<HTMLIFrameElement>("iframe[data-arcadekit-inspector]")
    expect(frame).not.toBeNull()

    // A second tool on the same tree is refused, because the kernel lets one watch a session at a time.
    const second = yield* Effect.flip(Effect.scoped(Inspect.mount(handle)))
    expect(second).toBeInstanceOf(Inspect.Unavailable)
    const third = yield* Effect.flip(Effect.scoped(Profile.attach(handle)))
    expect(third).toBeInstanceOf(Profile.Unavailable)

    for (let i = 0; i < 3; i++) yield* handle.tick
    const report = yield* panel.profile
    expect(report.format).toBe(2)
    // `attach` runs the first tick itself, before a tool can watch, so the window starts at the second.
    expect(report.ticks.map(tick => tick.tick)).toEqual([2, 3, 4])
    expect(report.ticks.at(-1)!.nodes.map(node => node.path)).toContain("Couriers")

    // A checkpoint of the selected tick, read against the session's own logic.
    const checkpoint = JSON.parse(yield* panel.checkpoint) as { readonly scene: string; readonly tick: number }
    expect(checkpoint.scene).toBe("Couriers")
    expect(checkpoint.tick).toBe(4)

    yield* panel.stop
    expect(document.querySelector("iframe[data-arcadekit-inspector]")).toBeNull()
    // The tree is free again, which is only true if the probe and the clock were handed back.
    yield* Effect.scoped(Profile.attach(handle))
  }).pipe(Effect.scoped, Effect.provide(memory)))

it.live("pauses and steps the clock of a running page", () =>
  Effect.gen(function*() {
    const element = yield* mount
    const handle = yield* Screen.attach(DepotView, element, { actions: [Pad] })
    yield* Effect.forkScoped(Screen.drive(handle, element))
    yield* until(() => expect(handle.shell.state.tick).toBeGreaterThan(1))
    handle.clock.pause()
    const stopped = handle.shell.state.tick
    yield* until(() => expect(handle.shell.state.tick).toBe(stopped))
    handle.clock.step()
    yield* until(() => expect(handle.shell.state.tick).toBe(stopped + 1))
    handle.clock.resume()
    yield* until(() => expect(handle.shell.state.tick).toBeGreaterThan(stopped + 1))
  }).pipe(Effect.scoped, Effect.provide(memory)))

it.live("asks the clock nothing while nobody watches a display frame", () =>
  Effect.gen(function*() {
    const element = yield* mount
    const handle = yield* Screen.attach(DepotView, element, { actions: [Pad] })
    const frames: number[] = []
    handle.draw({ alpha: 0, dropped: 0, backlog: 0 }, 16)
    handle.clock.watch({ drawn: frame => frames.push(frame.drawMs) })
    handle.draw({ alpha: 0, dropped: 0, backlog: 0 }, 32)
    handle.draw({ alpha: 0, dropped: 0, backlog: 0 }, 48)
    handle.clock.watch(undefined)
    handle.draw({ alpha: 0, dropped: 0, backlog: 0 }, 64)
    expect(frames).toHaveLength(2)
  }).pipe(Effect.scoped, Effect.provide(memory)))
