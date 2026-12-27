/** `Browser.run` in a real browser: its clock, its effects, whose view was clicked and whose key was typed. */
import { afterEach, expect, it, vi } from "@effect/vitest"
import { Cause, Context, Effect, Fiber, Layer, Logger, Option, Random } from "effect"
import { KeyValueStore } from "effect/persistence"
import { userEvent } from "vitest/browser"
import { Input, Node, Player, Seat, Session } from "arcadekit"
import { Browser, Canvas, Draw2D } from "arcadekit/browser"

const Pad = Input.actions("Probe", { Load: Input.button() })
const PadKeys = Input.bind(Pad, { Load: [Input.key("KeyL")] })

class Profile extends Context.Service<Profile, { readonly name: Effect.Effect<string> }>()("probe/Profile") {}

const mount = Effect.acquireRelease(Effect.sync(() => {
  const element = document.createElement("div")
  document.body.append(element)
  return element
}), element => Effect.sync(() => element.remove()))

const memory = Layer.provide(Input.layerStore({ key: "probe" }), KeyValueStore.layerMemory)
const wait = (ms: number) => Effect.promise(() => new Promise(resolve => setTimeout(resolve, ms)))

/** Poll until a check holds. A busy machine is slow, so only a result that never comes is a failure. */
const until = (check: () => void) => Effect.promise(() => vi.waitFor(check, { timeout: 5000, interval: 10 }))

afterEach(() => { vi.restoreAllMocks() })

class Root extends Node.Service<Root>()("Root", {
  make: Effect.fnUntraced(function*() {
    const name = yield* Node.state("none"), ticks = yield* Node.state(0)
    const load = Node.fork(Effect.flatMap(Profile.use(profile => profile.name), name.set))
    yield* Node.connect(Seat.anyone.pressed(Pad.Load), () => load)
    yield* Node.process(ticks.update(n => n + 1))
    return { name: name.get, ticks: ticks.get, load }
  })
}) {}
const RootView = Browser.node(Root, Effect.fnUntraced(function*(h, root) {
  return h.p.attrs({ class: "root", "data-ticks": String(yield* root.ticks) }).on("click", root.load).children(yield* root.name)
}))

it.live.each(["a key", "a click"])("an effect that %s starts outlives its tick and meets the app's services", by =>
  Effect.gen(function*() {
    const element = yield* mount
    yield* Effect.forkScoped(Browser.run(RootView, element).pipe(
      Effect.provideService(Profile, { name: Effect.andThen(Effect.sleep("60 millis"), Effect.succeed("Ada")) }),
      Effect.provide([memory, Input.layer(PadKeys)])
    ))
    yield* until(() => expect(element.querySelector(".root")).not.toBeNull())
    if (by === "a click") element.querySelector<HTMLElement>(".root")!.click()
    else yield* Effect.promise(() => userEvent.keyboard("l"))
    yield* until(() => expect(element.querySelector(".root")?.textContent).toBe("Ada"))
  }))

it.live("the clock runs at the fixed rate whatever the display does", () => Effect.gen(function*() {
  const element = yield* mount
  // A 250 Hz display.
  let now = 0
  const queue = new Map<number, FrameRequestCallback>()
  let id = 0
  vi.spyOn(window, "requestAnimationFrame").mockImplementation(callback => (queue.set(++id, callback), id))
  vi.spyOn(window, "cancelAnimationFrame").mockImplementation(at => void queue.delete(at))
  yield* Effect.forkScoped(Browser.run(RootView, element).pipe(
    Effect.provideService(Profile, { name: Effect.succeed("Ada") }), Effect.provide([memory, Input.layer(PadKeys)])
  ))
  yield* wait(20)
  const ticks = () => Number((element.querySelector(".root") as HTMLElement).dataset.ticks)
  const start = ticks()
  for (let frame = 0; frame <= 250; frame++) {
    const due = [...queue.values()]
    queue.clear()
    due.forEach(callback => callback(now))
    now += 4
    yield* wait(0)
  }
  expect(Math.abs(ticks() - start - 60)).toBeLessThanOrEqual(2)
}))

/** It counts what each player loaded. */
class Board extends Node.Service<Board>()("Board", {
  make: Effect.fnUntraced(function*() {
    const loads = yield* Node.state<Readonly<Record<string, number>>>({})
    yield* Node.connect(Player.anyone.pressed(Pad.Load), ({ by: player }) =>
      loads.update(now => ({ ...now, [player]: (now[player] ?? 0) + 1 })))
    return { loadsOf: (player: Player.Id) => Effect.map(loads.get, now => now[player] ?? 0) }
  })
}) {}
const BoardGame = Node.simulation(Board, { input: [Pad] })
/** What one player at this machine sees of the board. */
class Mine extends Node.Service<Mine>()("Mine", {
  make: Effect.fnUntraced(function*({ board }: { readonly board: Session.MatchOf<typeof BoardGame> }) {
    const { id: player } = yield* Player.Me
    return {
      player, load: Input.press(Pad.Load),
      loads: Effect.map(board.read(board => board.loadsOf(player)), Option.getOrElse(() => 0))
    }
  })
}) {}
const MineView = Browser.node(Mine, Effect.fnUntraced(function*(h, mine) {
  return h.button.attrs({ class: `mine-${mine.player}` }).on("click", mine.load).children(String(yield* mine.loads))
}))
class Shell extends Node.Service<Shell>()("Shell", {
  make: Effect.fnUntraced(function*() {
    const board = yield* Session.add("Board", BoardGame)
    yield* Seat.each("Mine", Mine, { in: board, props: () => ({ board }) })
  })
}) {}
const ShellView = Browser.node(Shell, h => h.div(...h.nodes(MineView)))

it.live("a click in a player's own view speaks for that player", () => Effect.gen(function*() {
  const element = yield* mount
  yield* Effect.forkScoped(Effect.provide(Browser.run(ShellView, element).pipe(Effect.provide(Input.layerSeats([{ controls: [PadKeys] }, { controls: [PadKeys] }]))), memory))
  yield* until(() => expect(element.querySelector(".mine-1")).not.toBeNull())
  ;(element.querySelector(".mine-1") as HTMLElement).click()
  yield* until(() => expect(element.querySelector(".mine-1")?.textContent).toBe("1"))
  expect(element.querySelector(".mine-0")?.textContent).toBe("0")
}))

it.live("a rebind is saved, and the next run starts from it", () => Effect.gen(function*() {
  const element = yield* mount
  const saved: unknown[] = []
  const store = { load: Effect.succeed([]), save: (bindings: unknown) => Effect.sync(() => void saved.push(bindings)) }
  class Setup extends Node.Service<Setup>()("Setup", {
    make: Seat.of(Seat.first).bindings.pipe(
      Effect.tap(keys => Node.connect(Seat.anyone.pressed(Pad.Load), () => keys.listen(Pad.Load)))
    )
  }) {}
  const SetupView = Browser.node(Setup, Effect.fnUntraced(function*(h, { listening }) {
    return h.p.attrs({ class: "setup" }).children((yield* listening) ? "listening" : "idle")
  }))
  yield* Effect.forkScoped(Browser.run(SetupView, element).pipe(
    Effect.provide(Input.layer(PadKeys)), Effect.provideService(Input.BindingStore, store)
  ))
  const shown = () => element.querySelector(".setup")?.textContent
  yield* until(() => expect(shown()).toBe("idle"))
  yield* Effect.promise(() => userEvent.keyboard("l"))
  yield* until(() => expect(shown()).toBe("listening"))
  yield* Effect.promise(() => userEvent.keyboard("q"))
  yield* until(() => expect(saved).toEqual([[{ action: "Probe.Load", sources: [Input.key("KeyL"), Input.key("KeyQ")], seat: 0 }]]))
}))

it.live("text typed into a field stays in the field", () => Effect.gen(function*() {
  const element = yield* mount
  const field = document.createElement("input")
  element.before(field)
  yield* Effect.addFinalizer(() => Effect.sync(() => field.remove()))
  yield* Effect.forkScoped(Browser.run(RootView, element).pipe(
    Effect.provideService(Profile, { name: Effect.succeed("Ada") }), Effect.provide([memory, Input.layer(PadKeys)])
  ))
  const ticks = () => Number(element.querySelector<HTMLElement>(".root")?.dataset["ticks"])
  yield* until(() => expect(ticks()).toBeGreaterThan(0))
  field.focus()
  yield* Effect.promise(() => userEvent.keyboard("lo{Backspace}"))
  // Nothing may happen, so give the page ten more ticks to get it wrong.
  const typed = ticks()
  yield* until(() => expect(ticks()).toBeGreaterThan(typed + 10))
  expect(field.value).toBe("l")
  expect(element.querySelector(".root")?.textContent).toBe("none")
}))

class Slider extends Node.Service<Slider>()("Slider", {
  make: Effect.fnUntraced(function*() {
    const taps = yield* Node.state(0), held = yield* Node.state(false)
    yield* Node.connect(Seat.anyone.pressed(Pad.Load), () => taps.update(n => n + 1))
    yield* Node.process(Effect.flatMap(Seat.of(Seat.first).read(Pad), ({ Load }) => held.set(Load)))
    return { taps: taps.get, held: held.get }
  })
}) {}
const SliderView = Browser.node(Slider, Effect.fnUntraced(function*(h, slider) {
  return h.div(
    // `h.input` is the HTML element. What a player holds comes from the node, so the two never shadow each other.
    h.input.attrs({ type: "range", id: "dial", min: "0", max: "9" }).value(String(yield* slider.taps)),
    h.output.attrs({ id: "held" }).children((yield* slider.held) ? "down" : "up")
  )
}))

it.live("an HTML view has the input element and what its node hears beside it", () =>
  Effect.gen(function*() {
    const element = yield* mount
    yield* Effect.forkScoped(Browser.run(SliderView, element).pipe(Effect.provide([memory, Input.layer(PadKeys)])))
    const dial = () => element.querySelector<HTMLInputElement>("#dial")
    yield* until(() => expect(dial()).not.toBeNull())
    expect(dial()!.type).toBe("range")
    expect(element.querySelector("#held")!.textContent).toBe("up")
    yield* Effect.promise(() => userEvent.keyboard("{l>}"))
    yield* until(() => expect(element.querySelector("#held")!.textContent).toBe("down"))
    expect(dial()!.value).toBe("1")
    yield* Effect.promise(() => userEvent.keyboard("{/l}"))
    yield* until(() => expect(element.querySelector("#held")!.textContent).toBe("up"))
  }))

it.live("a page that provides no store keeps its bindings while it is open", () => Effect.gen(function*() {
  const element = yield* mount
  class Setup extends Node.Service<Setup>()("Setup", {
    make: Effect.map(Seat.of(Seat.first).bindings, keys =>
      ({ remap: keys.use(Input.bind(Pad, { Load: [Input.key("KeyQ")] })), key: keys.label(Pad.Load) }))
  }) {}
  const SetupView = Browser.node(Setup, Effect.fnUntraced(function*(h, { remap, key }) {
    return h.button.attrs({ class: "setup" }).on("click", remap).children(yield* key)
  }))
  yield* Effect.forkScoped(Browser.run(SetupView, element).pipe(Effect.provide(Input.layer(PadKeys))))
  const button = () => element.querySelector<HTMLElement>(".setup")!
  yield* until(() => expect(button()?.textContent).toContain("L"))
  button().click()
  yield* until(() => expect(button().textContent).toContain("Q"))
}))

it.live("a page that is one game shows a node that follows it or a screen of it, with its seats, seed and props", () =>
  Effect.gen(function*() {
    class Tug extends Node.Service<Tug>()("Tug", {
      make: Effect.fnUntraced(function*({ rope }: { readonly rope: number }) {
        const pull = yield* Node.state(rope), luck = yield* Random.next
        // Both seats have the same key, and only the first player pulls.
        yield* Node.connect(Player.of(Player.Id.make("0")).pressed(Pad.Load), () => pull.update(n => n + 1))
        return { pull: pull.get, luck }
      })
    }) {}
    const TugGame = Node.simulation(Tug, { input: [Pad] })
    const TugScreen = Browser.node(Tug, Effect.fnUntraced(function*(h, tug) {
      return h.p.attrs({ class: "tug", "data-luck": String(tug.luck) }).children(`${yield* tug.pull} for ${h.seats.length}`)
    }))
    class Rope extends Node.Service<Rope>()("Rope", {
      make: (tug: Node.Observed<typeof Tug>) =>
        Draw2D.Rect.add("Rope", { x: 0, y: 0, width: tug.pull, height: 20, fill: "red" })
    }) {}
    const html = yield* mount, painted = yield* mount
    const options = { props: { rope: 5 }, seed: 9 }
    yield* Effect.forkScoped(Browser.run(Browser.game(TugGame, TugScreen, options), html).pipe(Effect.provide(Input.layerSeats([{ controls: [PadKeys] }, { controls: [PadKeys] }]))))
    yield* Effect.forkScoped(Browser.run(
      Browser.game(TugGame, Rope, { ...options, size: [40, 20], label: "A rope" }), painted
    ).pipe(Effect.provide([Canvas.layer, Input.layer(PadKeys)])))
    const shown = () => html.querySelector<HTMLElement>("main > .tug")
    yield* until(() => expect(shown()?.textContent).toBe("5 for 2"))
    yield* Effect.promise(() => userEvent.keyboard("l"))
    yield* until(() => expect(shown()?.textContent).toBe("6 for 2"))
    const seeded = (yield* Session.run(TugGame, options)).read(tug => tug.luck)
    expect(Number(shown()?.dataset["luck"])).toBe(seeded)
    yield* until(() => expect(painted.querySelector("[data-arcadekit-surface]:has(canvas)")?.getAttribute("aria-label")).toBe("A rope"))
  }))

class Fuse extends Node.Service<Fuse>()("Fuse", {
  make: Effect.fnUntraced(function*(props: { readonly left: number }) {
    const left = yield* Node.state(props.left)
    yield* Node.process(Effect.gen(function*() {
      if ((yield* left.get) === 0) throw new Error("the fuse ran out")
      yield* left.update(n => n - 1)
    }))
    return { left: left.get }
  })
}) {}
const FuseView = Browser.node(Fuse, (h, fuse) => Effect.map(fuse.left, left => h.p.children(String(left))))
const burning = (left: number, element: Element) => Browser.run(FuseView, element, { props: { left } })

it.live.each([["while it plays", 5], ["on its first tick", 0]] as const)(
  "a page whose rule throws %s says why", ([, left]) => Effect.gen(function*() {
    const element = yield* mount
    const logged: string[] = []
    const logger = Logger.make(({ cause }) => { logged.push(Cause.pretty(cause)) })
    // Pages start with `Effect.runFork` and never look at the fiber.
    yield* Effect.forkScoped(Effect.scoped(burning(left, element)).pipe(Effect.provide(Logger.layer([logger]))))
    yield* until(() => expect(logged).toHaveLength(1))
    expect(logged[0]).toContain("the fuse ran out")
  })
)

it.live("a page that is closed reports nothing", () => Effect.gen(function*() {
  const element = yield* mount
  const logged: string[] = []
  const logger = Logger.make(({ cause }) => { logged.push(Cause.pretty(cause)) })
  const page = yield* Effect.forkScoped(Effect.scoped(burning(1000, element)).pipe(
    Effect.provide(Logger.layer([logger]))
  ))
  yield* until(() => expect(element.querySelector("p")).not.toBeNull())
  yield* Fiber.interrupt(page)
  expect(logged).toEqual([])
}))
