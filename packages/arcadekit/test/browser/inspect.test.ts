/**
 * The inspector in a real browser: what it mounts, what it refuses, and what it leaves behind.
 *
 * The panel's own behaviour over a whole page is checked end to end in `packages/arcadekit/test/inspect.e2e.mjs`. These are the edges a
 * page can hit: two tools on one page, a stop that releases the clock, and a tick that costs nothing once nobody
 * watches.
 */
import { expect, it, vi } from "@effect/vitest"
import { Effect, Layer } from "effect"
import { KeyValueStore } from "effect/persistence"
import { Input, Node, Player, Seat, Session } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Inspector, Profiler } from "arcadekit/inspector"
import { Replay } from "arcadekit/replay"
import { CouriersGame, Dispatch } from "../fixtures/couriers/couriers.ts"

const Pad = Input.actions("Probe", { Send: Input.button() })
const PadKeys = Input.bind(Pad, { Send: [Input.key("KeyS")] })

class Depot extends Node.Service<Depot>()("Depot", {
  make: Effect.fnUntraced(function*() {
    const sent = yield* Node.state(0)
    yield* Session.add("Route", CouriersGame, { props: { distance: 12 } })
    yield* Node.connect(Seat.anyone.pressed(Pad.Send), () =>
      Effect.andThen(sent.update(n => n + 1), Seat.of(Seat.first).tell(new Dispatch({ parcel: "p", speed: 2 }))))
    yield* Node.process(Effect.void)
    return { sent: sent.get }
  })
}) {}
const DepotView = Browser.node(Depot, (h, { sent }) =>
  Effect.map(sent, sent => h.p.attrs({ class: "depot" }).children(String(sent))))

const memory = Layer.provide(Input.layerStore({ key: "probe" }), KeyValueStore.layerMemory)

const mount = Effect.acquireRelease(
  Effect.sync(() => {
    const element = document.createElement("div")
    document.body.append(element)
    return element
  }),
  element => Effect.sync(() => element.remove())
)

const until = (check: () => void) => Effect.promise(() => vi.waitFor(check, { timeout: 5000, interval: 10 }))

it.live("mounts one panel over a page and takes it away again", () =>
  Effect.gen(function*() {
    const element = yield* mount
    const handle = yield* Browser.attach(DepotView, element).pipe(Effect.provide(Input.layer(PadKeys)))
    const panel = yield* Inspector.mount(handle, { open: true })
    const frame = document.querySelector<HTMLIFrameElement>("iframe[data-arcadekit-inspector]")
    expect(frame).not.toBeNull()

    // A second tool on the same page is refused, and the first one keeps what it has.
    const second = yield* Effect.flip(Effect.scoped(Inspector.mount(handle)))
    expect(second).toBeInstanceOf(Inspector.Unavailable)
    const third = yield* Effect.flip(Effect.scoped(Profiler.attach(handle)))
    expect(third).toBeInstanceOf(Profiler.Unavailable)

    for (let i = 0; i < 3; i++) yield* handle.tick
    const report = yield* panel.profile
    expect(report.format).toBe(3)
    // `attach` runs the first tick itself, before a tool can watch, so the window starts at the second.
    expect(report.ticks.map(tick => tick.tick)).toEqual([2, 3, 4])
    // The page at the empty path, then its session at the path of the node that holds it.
    const [route] = handle.page.sessions.keys()
    const { nodes } = report.ticks.at(-1)!
    expect(new Map(nodes.map(({ at, timings }) => [at, timings.map(row => row.name)]))).toEqual(new Map([
      ["", ["Depot"]], [route, ["Drift", "Delivery", "World"]]
    ]))

    // The page has no checkpoint of its own, so this is that of the session on it, at the selected tick.
    const checkpoint = JSON.parse(yield* panel.checkpoint) as { readonly game: string; readonly tick: number }
    expect(checkpoint.game).toBe("Couriers")
    expect(checkpoint.tick).toBe(4)

    yield* panel.stop
    expect(document.querySelector("iframe[data-arcadekit-inspector]")).toBeNull()
    // The page is free again, which is only true if the probe and the clock were handed back.
    yield* Effect.scoped(Profiler.attach(handle))
  }).pipe(Effect.scoped, Effect.provide(memory)))

/** The panel's own document. */
const panelOf = () => document.querySelector<HTMLIFrameElement>("iframe[data-arcadekit-inspector]")!.contentDocument!
const choose = (session: string) => {
  const picker = panelOf().querySelector<HTMLSelectElement>("#session")!
  picker.value = session
  picker.dispatchEvent(new Event("change"))
}

it.live("says why a session has no nodes while its room is silent", () =>
  Effect.gen(function*() {
    class Lobby extends Node.Service<Lobby>()("Lobby", {
      make: () => Effect.asVoid(Session.add("Route", CouriersGame, { at: Session.room("route"), props: { distance: 12 } }))
    }) {}
    const element = yield* mount
    const handle = yield* Browser.attach(Browser.node(Lobby, h => h.p("Lobby")), element)
    yield* Inspector.mount(handle, { open: true })
    yield* handle.tick
    const [route] = handle.page.sessions.keys()
    choose(route!)
    const text = panelOf().querySelector("#content")!.textContent
    expect(text).toContain("The room has not answered yet.")
    expect(text).toContain("connecting")
    // The page itself is there all the same.
    choose("")
    expect(panelOf().querySelector("#content")!.textContent).toContain("Lobby")
  }).pipe(Effect.scoped, Effect.provide([
    memory, Layer.succeed(Session.Transport)(Session.Transport.of({ connect: () => Effect.never }))
  ])))

it.live("says whose a branch is, of the page and of the game", () =>
  Effect.gen(function*() {
    class Car extends Node.Service<Car>()("Car", { make: () => Node.process(Effect.void) }) {}
    class Track extends Node.Service<Track>()("Track", { make: Effect.asVoid(Player.each("Cars", Car)) }) {}
    class Hud extends Node.Service<Hud>()("Hud", { make: () => Node.process(Effect.void) }) {}
    class Couch extends Node.Service<Couch>()("Couch", {
      make: Effect.gen(function*() {
        const match = yield* Session.add("Race", Node.simulation(Track, { players: 2 }))
        yield* Seat.each("Huds", Hud, { in: match })
      })
    }) {}
    const element = yield* mount
    const handle = yield* Browser.attach(Browser.node(Couch, h => h.p("Couch")), element).pipe(Effect.provide(Input.layerSeats([{ controls: [] }, { controls: [] }])))
    yield* Inspector.mount(handle, { open: true })
    for (let i = 0; i < 3; i++) yield* handle.tick
    const shown = (type: string) => {
      const rows = [...panelOf().querySelectorAll<HTMLElement>("#content button.node")]
      rows.filter(row => row.querySelector("strong")!.textContent === type).at(-1)!.click()
      return panelOf().querySelector("#content .held")!.textContent!
    }
    const hud = shown("Hud")
    expect(hud).toMatch(/Seat[^]*id1[^]*Player[^]*id"1"[^]*slot1/)
    choose([...handle.page.sessions.keys()][0]!)
    const car = shown("Car")
    expect(car).toMatch(/Player[^]*id"1"[^]*slot1/)
    expect(car).not.toContain("Seat")
  }).pipe(Effect.scoped, Effect.provide(memory)))

it.live("opens a recording and shows any tick of it, and the game does not notice", () =>
  Effect.gen(function*() {
    const other = yield* Session.run(CouriersGame, { props: { distance: 12 }, record: true })
    other.tell("0", new Dispatch({ parcel: "p", speed: 5 }))
    for (let i = 0; i < 4; i++) yield* other.tick()
    const recording = Replay.encode(other.recording()!)

    const element = yield* mount
    const handle = yield* Browser.attach(DepotView, element).pipe(Effect.provide(Input.layer(PadKeys)))
    yield* Inspector.mount(handle, { open: true })
    yield* handle.tick
    const [route] = handle.page.sessions.keys(), before = handle.page.sessions.get(route!)!.running!.state
    choose(route!)
    const file = panelOf().querySelector<HTMLInputElement>("#file")!, files = new DataTransfer()
    files.items.add(new File([recording], "route.replay.json", { type: "application/json" }))
    file.files = files.files
    file.dispatchEvent(new Event("change"))
    const text = (id: string) => panelOf().querySelector("#" + id)!.textContent
    yield* until(() => expect(text("notice")).toBe("Replay of Couriers · 4 ticks"))
    expect(text("tick")).toBe("Tick 4")
    // The parcel crosses the line in the third tick.
    const delivered = () => panelOf().querySelector("#content .held .number")!.textContent
    expect(delivered()).toBe("1")
    const cursor = panelOf().querySelector<HTMLInputElement>("#cursor")!
    cursor.value = "2"
    cursor.dispatchEvent(new Event("input"))
    expect(text("tick")).toBe("Tick 2")
    expect(delivered()).toBe("0")
    expect(handle.page.sessions.get(route!)!.running!.state).toBe(before)
  }).pipe(Effect.scoped, Effect.provide(memory)))

it.live("pauses and steps the clock of a running page", () =>
  Effect.gen(function*() {
    const element = yield* mount
    const handle = yield* Browser.attach(DepotView, element).pipe(Effect.provide(Input.layer(PadKeys)))
    yield* Effect.forkScoped(Browser.drive(handle, element))
    yield* until(() => expect(handle.page.tick).toBeGreaterThan(1))
    handle.clock.pause()
    const stopped = handle.page.tick
    yield* until(() => expect(handle.page.tick).toBe(stopped))
    handle.clock.step()
    yield* until(() => expect(handle.page.tick).toBe(stopped + 1))
    handle.clock.resume()
    yield* until(() => expect(handle.page.tick).toBeGreaterThan(stopped + 1))
  }).pipe(Effect.scoped, Effect.provide(memory)))

it.live("asks the clock nothing while nobody watches a display frame", () =>
  Effect.gen(function*() {
    const element = yield* mount
    const handle = yield* Browser.attach(DepotView, element).pipe(Effect.provide(Input.layer(PadKeys)))
    const frames: number[] = []
    handle.draw({ alpha: 0, dropped: 0, backlog: 0 }, 16)
    handle.clock.watch({ drawn: frame => frames.push(frame.drawMs) })
    handle.draw({ alpha: 0, dropped: 0, backlog: 0 }, 32)
    handle.draw({ alpha: 0, dropped: 0, backlog: 0 }, 48)
    handle.clock.watch(undefined)
    handle.draw({ alpha: 0, dropped: 0, backlog: 0 }, 64)
    expect(frames).toHaveLength(2)
  }).pipe(Effect.scoped, Effect.provide(memory)))
