/**
 * The inspector in a real browser: which games it lists, what it says when it shows none, and what it leaves behind.
 *
 * The panel's own behaviour over a whole page is checked end to end in `packages/arcadekit/test/inspect.e2e.mjs`. These are the edges a
 * program can hit: two pages under one panel, another tool on a page, a panel that goes before its game, and a tick that
 * costs nothing once nobody watches.
 */
import { expect, it, vi } from "@effect/vitest"
import { Effect, Exit, Fiber, Layer, Scope } from "effect"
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

/** A second page, to tell from the first one. */
class Kiosk extends Node.Service<Kiosk>()("Kiosk", { make: () => Node.process(Effect.void) }) {}
const KioskView = Browser.node(Kiosk, h => h.p("Kiosk"))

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

const frames = () => [...document.querySelectorAll<HTMLIFrameElement>("iframe[data-arcadekit-inspector]")]
/** The document of the one panel there is. */
const panelOf = () => {
  expect(frames()).toHaveLength(1)
  return frames()[0]!.contentDocument!
}
const ticksOf = Effect.map((report: Profiler.Report) => report.ticks.map(({ tick }) => tick))
const text = (id: string) => panelOf().querySelector("#" + id)!.textContent
const click = (selector: string) => panelOf().querySelector<HTMLButtonElement>(selector)!.click()
const visible = (id: string) => panelOf().getElementById(id)!.checkVisibility()
const opened = () => !panelOf().querySelector("main")!.hidden
const picker = () => panelOf().querySelector<HTMLSelectElement>("#session")!
const groups = () => [...picker().querySelectorAll("optgroup")]
/** Each game in the picker, with its parts. */
const listed = () => groups().map(group => [group.label, [...group.children].map(part => part.textContent)])
/** Pick a part of a game. With more than one game, an option names its game, so a closed picker still says which. */
const choose = (game: string, part: string) => {
  const option = [...groups().find(group => group.label === game)!.children]
    .find(it => it.textContent === part || it.textContent === game + " · " + part)
  picker().selectedIndex = [...picker().options].indexOf(option as HTMLOptionElement)
  picker().dispatchEvent(new Event("change"))
}

it.live("shows a page that runs under the layer, and goes when the page does", () =>
  Effect.gen(function*() {
    const element = yield* mount
    const running = yield* Effect.forkScoped(Browser.run(DepotView, element).pipe(
      Effect.provide([memory, Input.layer(PadKeys), Inspector.layer({ open: true })]), Effect.scoped))
    yield* until(() => expect(Number(text("tick").replace("Tick ", ""))).toBeGreaterThan(2))
    expect(text("content")).toContain("Depot")
    yield* Fiber.interrupt(running)
    expect(frames()).toHaveLength(0)
    expect(element.childElementCount).toBe(0)
  }).pipe(Effect.scoped))

it.live("measures a page and its session, and leaves both to go on when the layer is gone", () =>
  Effect.gen(function*() {
    const layer = yield* Scope.make()
    const context = yield* Layer.buildWithScope(Inspector.layer({ open: true }), layer)
    const handle = yield* Browser.attach(DepotView, yield* mount).pipe(
      Effect.provide(Input.layer(PadKeys)), Effect.provide(context))
    const panel = yield* Effect.provide(Inspector.Inspector, context)
    const profiler = yield* Profiler.attach(handle)

    for (let i = 0; i < 3; i++) yield* handle.tick
    const report = yield* panel.profile
    // The profiler watches the same page, and both read the same of it.
    const measured = ({ ticks }: Profiler.Report) => ticks.map(({ ms, nodes, tick }) => ({ ms, nodes, tick }))
    expect(measured(yield* profiler.snapshot)).toEqual(measured(report))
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

    // The clock goes back running, although the panel had stopped it.
    click("#pause")
    yield* handle.tick
    expect(handle.page.tick).toBe(4)
    yield* Scope.close(layer, Exit.void)
    expect(frames()).toHaveLength(0)
    yield* handle.tick
    expect(handle.page.tick).toBe(5)
    expect(yield* ticksOf(profiler.snapshot)).toEqual([2, 3, 4, 5])
    expect(yield* Effect.flip(panel.profile)).toBeInstanceOf(Inspector.ReadFailed)
  }).pipe(Effect.scoped, Effect.provide(memory)))

it.live("resumes the game that it paused when it minimizes, and not one that another tool paused", () =>
  Effect.gen(function*() {
    const handle = yield* Browser.attach(KioskView, yield* mount)
    const panel = yield* Inspector.Inspector
    click("#pause")
    expect(handle.clock.paused).toBe(true)
    yield* panel.close
    expect(handle.clock.paused).toBe(false)
    handle.clock.pause()
    yield* panel.open
    yield* panel.close
    expect(handle.clock.paused).toBe(true)
    // Asked for, it starts whoever stopped it.
    yield* panel.open
    click("#pause")
    expect(handle.clock.paused).toBe(false)
  }).pipe(Effect.scoped, Effect.provide([memory, Inspector.layer({ open: true })])))

it.live("remembers that it was opened until there is a game", () =>
  Effect.gen(function*() {
    const panel = yield* Inspector.Inspector
    expect(opened()).toBe(false)
    expect(yield* Effect.flip(panel.profile)).toBeInstanceOf(Inspector.ReadFailed)
    yield* panel.open
    expect(opened()).toBe(true)
    expect(text("content")).toContain("Nothing to inspect")
    yield* Browser.attach(KioskView, yield* mount)
    expect(opened()).toBe(true)
    expect(text("content")).toContain("Kiosk")
    yield* panel.close
    expect(opened()).toBe(false)
  }).pipe(Effect.scoped, Effect.provide([memory, Inspector.layer()])))

it.live("lists the parts of every game, and shows the picked one with the ticks it ran unseen", () =>
  Effect.gen(function*() {
    const panel = yield* Inspector.Inspector, [window] = frames()
    const depot = yield* Browser.attach(DepotView, yield* mount).pipe(Effect.provide(Input.layer(PadKeys)))
    const kiosk = yield* Browser.attach(KioskView, yield* mount)
    const [route] = depot.page.sessions.keys()
    expect(listed()).toEqual([["Depot", ["Depot · Page", "Depot · " + route]], ["Kiosk", ["Kiosk · Page"]]])
    expect(text("content")).toContain("Depot")
    for (let i = 0; i < 3; i++) yield* kiosk.tick
    click("#world")
    click("#pause")
    expect(depot.clock.paused).toBe(true)

    choose("Kiosk", "Page")
    // The tab stays, and the game that the panel paused runs on.
    expect(panelOf().querySelector("#world")!.ariaPressed).toBe("true")
    expect([depot.clock.paused, kiosk.clock.paused]).toEqual([false, false])
    click("#nodes")
    expect(text("content")).toContain("Kiosk")
    expect(text("content")).not.toContain("Depot")
    expect(text("tick")).toBe("Tick 4")
    expect(yield* ticksOf(panel.profile)).toEqual([2, 3, 4])

    for (let i = 0; i < 2; i++) yield* depot.tick
    choose("Depot", route!)
    expect(text("content")).toContain("Couriers")
    expect(yield* ticksOf(panel.profile)).toEqual([2, 3])
    expect((JSON.parse(yield* panel.checkpoint) as { readonly game: string }).game).toBe("Couriers")
    expect(frames()).toEqual([window])
  }).pipe(Effect.scoped, Effect.provide([memory, Inspector.layer({ open: true })])))

it.live("starts the next game with the choices of the user, and drops a file that was read for the last one", () =>
  Effect.gen(function*() {
    yield* Browser.attach(DepotView, yield* mount).pipe(Effect.provide(Input.layer(PadKeys)))
    yield* Browser.attach(KioskView, yield* mount)
    click("#profile")
    click("#collisions")
    const file = panelOf().querySelector<HTMLInputElement>("#file")!, files = new DataTransfer()
    files.items.add(new File(["no recording"], "route.replay.json", { type: "application/json" }))
    file.files = files.files
    file.dispatchEvent(new Event("change"))
    choose("Kiosk", "Page")
    expect(panelOf().querySelector("#collisions")!.ariaPressed).toBe("true")
    yield* Effect.sleep(200)
    expect(text("notice")).toBe("")
    expect(picker().title).toBe("Kiosk")
  }).pipe(Effect.scoped, Effect.provide([memory, Inspector.layer({ open: true, collisions: { surface: () => undefined } })])))

it.live("lists a session that a test steps beside a page", () =>
  Effect.gen(function*() {
    const panel = yield* Inspector.Inspector
    yield* Browser.attach(KioskView, yield* mount)
    expect(picker().hidden).toBe(true)
    const session = yield* Session.run(CouriersGame, { props: { distance: 12 } })
    yield* panel.watch(session)
    expect(picker().hidden).toBe(false)
    expect(listed()).toEqual([["Kiosk", ["Kiosk · Page"]], ["Couriers", ["Couriers · Session"]]])
    yield* session.tick()
    choose("Couriers", "Session")
    expect(text("content")).toContain("Couriers")
    expect(yield* ticksOf(panel.profile)).toEqual([1])
  }).pipe(Effect.scoped, Effect.provide([memory, Inspector.layer({ open: true })])))

it.live("numbers the games of one name, and a game keeps its name when the other ends", () =>
  Effect.gen(function*() {
    const first = yield* Scope.make()
    yield* Scope.provide(Browser.attach(KioskView, yield* mount), first)
    yield* Browser.attach(KioskView, yield* mount)
    yield* Browser.attach(DepotView, yield* mount).pipe(Effect.provide(Input.layer(PadKeys)))
    const names = () => listed().map(([name]) => name)
    expect(names()).toEqual(["Kiosk", "Kiosk 2", "Depot"])
    choose("Depot", "Page")
    // A game that is not shown leaves the picker and nothing else.
    yield* Scope.close(first, Exit.void)
    expect(names()).toEqual(["Kiosk 2", "Depot"])
    expect(text("content")).toContain("Depot")
    expect(picker().selectedOptions[0]!.parentElement).toBe(groups()[1])
  }).pipe(Effect.scoped, Effect.provide([memory, Inspector.layer({ open: true })])))

it.live("shows the next page in the same place when the one it shows closes", () =>
  Effect.gen(function*() {
    const first = yield* Scope.make(), second = yield* Scope.make()
    yield* Scope.provide(Browser.attach(DepotView, yield* mount).pipe(Effect.provide(Input.layer(PadKeys))), first)
    const kiosk = yield* Scope.provide(Browser.attach(KioskView, yield* mount), second)
    expect(text("content")).toContain("Depot")
    click("#launcher")
    click("button[value=TopLeft]")

    yield* Scope.close(first, Exit.void)
    expect(text("content")).toContain("Kiosk")
    expect(text("content")).not.toContain("Depot")
    expect(opened()).toBe(true)
    const { left, top } = frames()[0]!.getBoundingClientRect()
    expect([left, top]).toEqual([12, 12])
    yield* kiosk.tick
    expect((yield* (yield* Inspector.Inspector).profile).ticks.map(({ tick }) => tick)).toEqual([2])

    yield* Scope.close(second, Exit.void)
    expect(text("content")).toContain("Nothing to inspect")
    expect(opened()).toBe(true)
  }).pipe(Effect.scoped, Effect.provide([memory, Inspector.layer({ open: true })])))

it.live("shows a session that a test steps for as long as it is watched", () =>
  Effect.gen(function*() {
    const panel = yield* Inspector.Inspector
    const session = yield* Session.run(CouriersGame, { props: { distance: 12 } })
    yield* Effect.scoped(Effect.gen(function*() {
      yield* panel.watch(session)
      yield* session.tick()
      expect((yield* panel.profile).ticks.map(({ tick }) => tick)).toEqual([1])
      yield* until(() => expect(text("content")).toContain("Couriers"))
    }))
    expect(text("content")).toContain("Nothing to inspect")
  }).pipe(Effect.scoped, Effect.provide(Inspector.layer({ open: true }))))

it.live("shows a game that another tool watches already, and goes on when the other leaves", () =>
  Effect.gen(function*() {
    const panel = yield* Inspector.Inspector, tool = yield* Scope.make()
    const session = yield* Session.run(CouriersGame, { props: { distance: 12 } })
    const profiler = yield* Scope.provide(Profiler.attach(session), tool)
    yield* session.tick()
    yield* panel.watch(session)
    yield* session.tick()
    expect(yield* ticksOf(profiler.snapshot)).toEqual([1, 2])
    expect(yield* ticksOf(panel.profile)).toEqual([2])

    yield* Scope.close(tool, Exit.void)
    yield* session.tick()
    expect(yield* ticksOf(profiler.snapshot)).toEqual([1, 2])
    expect(yield* ticksOf(panel.profile)).toEqual([2, 3])
  }).pipe(Effect.scoped, Effect.provide(Inspector.layer({ open: true }))))

it.live("says why it cannot show a game, which goes on, and shows the next one", () =>
  Effect.gen(function*() {
    const panel = yield* Inspector.Inspector
    const session = yield* Session.run(CouriersGame, { props: { distance: 12 } })
    yield* panel.watch({ ...session, get state(): never { throw new Error("It has no state") } })
    expect(text("content")).toContain("The inspector failed on this game")
    expect(text("content")).toContain("It has no state")
    expect(yield* Effect.flip(panel.profile)).toBeInstanceOf(Inspector.ReadFailed)
    expect((yield* session.tick()).tick).toBe(1)
    yield* Browser.attach(KioskView, yield* mount)
    expect(text("content")).toContain("Kiosk")
    expect(visible("pause")).toBe(true)
    // The failure stays there to read, with a way back.
    choose("Couriers", "Session")
    expect(text("content")).toContain("It has no state")
    expect(["session", "pause", "load"].map(visible)).toEqual([true, false, false])
    choose("Kiosk", "Page")
    expect(text("content")).toContain("Kiosk")
  }).pipe(Effect.scoped, Effect.provide([memory, Inspector.layer({ open: true })])))

it.live("says why a session has no nodes while its room is silent", () =>
  Effect.gen(function*() {
    class Lobby extends Node.Service<Lobby>()("Lobby", {
      make: () => Effect.asVoid(Session.add("Route", CouriersGame, { at: Session.room("route"), props: { distance: 12 } }))
    }) {}
    const element = yield* mount
    const handle = yield* Browser.attach(Browser.node(Lobby, h => h.p("Lobby")), element)
    yield* handle.tick
    const [route] = handle.page.sessions.keys()
    choose("Lobby", route!)
    expect(text("content")).toContain("The room has not answered yet.")
    expect(text("content")).toContain("connecting")
    // The page itself is there all the same.
    choose("Lobby", "Page")
    expect(text("content")).toContain("Lobby")
  }).pipe(Effect.scoped, Effect.provide([
    memory, Inspector.layer({ open: true }), Layer.succeed(Session.Transport)(Session.Transport.of({ connect: () => Effect.never }))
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
    for (let i = 0; i < 3; i++) yield* handle.tick
    const shown = (type: string) => {
      const rows = [...panelOf().querySelectorAll<HTMLElement>("#content button.node")]
      rows.filter(row => row.querySelector("strong")!.textContent === type).at(-1)!.click()
      return panelOf().querySelector("#content .held")!.textContent!
    }
    const hud = shown("Hud")
    expect(hud).toMatch(/Seat[^]*id1[^]*Player[^]*id"1"[^]*slot1/)
    choose("Couch", [...handle.page.sessions.keys()][0]!)
    const car = shown("Car")
    expect(car).toMatch(/Player[^]*id"1"[^]*slot1/)
    expect(car).not.toContain("Seat")
  }).pipe(Effect.scoped, Effect.provide([memory, Inspector.layer({ open: true })])))

it.live("opens a recording and shows any tick of it, and the game does not notice", () =>
  Effect.gen(function*() {
    const other = yield* Session.run(CouriersGame, { props: { distance: 12 }, record: true })
    other.tell("0", new Dispatch({ parcel: "p", speed: 5 }))
    for (let i = 0; i < 4; i++) yield* other.tick()
    const recording = Replay.encode(other.recording()!)

    const element = yield* mount
    const handle = yield* Browser.attach(DepotView, element).pipe(Effect.provide(Input.layer(PadKeys)))
    yield* handle.tick
    const [route] = handle.page.sessions.keys(), before = handle.page.sessions.get(route!)!.running!.state
    choose("Depot", route!)
    const file = panelOf().querySelector<HTMLInputElement>("#file")!, files = new DataTransfer()
    files.items.add(new File([recording], "route.replay.json", { type: "application/json" }))
    file.files = files.files
    file.dispatchEvent(new Event("change"))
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
  }).pipe(Effect.scoped, Effect.provide([memory, Inspector.layer({ open: true })])))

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

it.live("tells every listener of the clock the same frames, and measures none while nobody listens", () =>
  Effect.gen(function*() {
    const element = yield* mount
    const handle = yield* Browser.attach(DepotView, element).pipe(Effect.provide(Input.layer(PadKeys)))
    const now = yield* Effect.acquireRelease(
      Effect.sync(() => vi.spyOn(performance, "now")), spy => Effect.sync(() => spy.mockRestore()))
    /** Draw one frame, and say how often that read the time. */
    const draw = (time: number) => {
      now.mockClear()
      handle.draw({ alpha: 0, dropped: 0, backlog: 0 }, time)
      return now.mock.calls.length
    }
    const listen = () => {
      const heard: (readonly [intervalMs: number | null, steps: number])[] = []
      return { heard, leave: handle.clock.watch({ drawn: ({ intervalMs, steps }) => heard.push([intervalMs, steps]) }) }
    }
    expect(draw(16)).toBe(0)
    const first = listen()
    expect(draw(32)).toBe(2)
    yield* handle.tick
    const second = listen()
    // Two tools cost no more questions than one.
    expect(draw(48)).toBe(2)
    first.leave()
    first.leave()
    draw(64)
    second.leave()
    yield* handle.tick
    expect(draw(80)).toBe(0)
    yield* handle.tick
    // Everybody had left, so the count starts again.
    const third = listen()
    draw(96)
    expect(first.heard).toEqual([[null, 0], [16, 1]])
    expect(second.heard).toEqual([[16, 1], [16, 0]])
    expect(third.heard).toEqual([[null, 0]])
  }).pipe(Effect.scoped, Effect.provide(memory)))
