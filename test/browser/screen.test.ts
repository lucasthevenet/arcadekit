/** `Screen.run` in a real browser: its clock, its effects, whose view was clicked and whose key was typed. */
import { afterEach, expect, it, vi } from "@effect/vitest"
import { Context, Effect, Layer, Schema } from "effect"
import { KeyValueStore } from "effect/persistence"
import { userEvent } from "vitest/browser"
import { Actions, Message, Player, Scene, Session } from "arcadekit"
import { Canvas, Screen } from "arcadekit/browser"

const Pad = Actions.actions("probe", { load: Actions.button([Actions.key("KeyL")]) })

class Loaded extends Message.make("Loaded", { input: { name: Schema.String } }) {}
class Profile extends Context.Service<Profile, { readonly name: Effect.Effect<string> }>()("probe/Profile") {}

const mount = Effect.acquireRelease(Effect.sync(() => {
  const element = document.createElement("div")
  document.body.append(element)
  return element
}), element => Effect.sync(() => element.remove()))

const memory = Layer.provide(Actions.layerBindings({ key: "probe" }), KeyValueStore.layerMemory)
const wait = (ms: number) => Effect.promise(() => new Promise(resolve => setTimeout(resolve, ms)))

/** Poll until a check holds. A busy machine is slow, so only a result that never comes is a failure. */
const until = (check: () => void) => Effect.promise(() => vi.waitFor(check, { timeout: 5000, interval: 10 }))

afterEach(() => { vi.restoreAllMocks() })

const Root = Scene.local({
  name: "Root", model: Schema.Struct({ name: Schema.String, ticks: Schema.Int }), messages: [Loaded], input: { load: Pad.load }
})
const RootLogic = Root.logic({
  init: () => ({ name: "none", ticks: 0 }),
  press: { load: $ => $.run(Effect.map(Profile.use(profile => profile.name), name => new Loaded({ name }))) },
  update: { Loaded: ($, { name }) => $.evolve({ name }) },
  step: $ => $.evolve({ ticks: n => n + 1 })
})
const RootView = Screen.scene(RootLogic).make({
  view: (h, model) => h.p.attrs({ class: "root", "data-ticks": String(model.ticks) }).children(model.name)
})

it.live("an effect a scene starts outlives its tick and meets the app's services", () => Effect.gen(function*() {
  const element = yield* mount
  yield* Effect.forkScoped(Screen.run(RootView, element, { actions: [Pad] }).pipe(
    Effect.provideService(Profile, { name: Effect.andThen(Effect.sleep("60 millis"), Effect.succeed("Ada")) }),
    Effect.provide(memory)
  ))
  yield* until(() => expect(element.querySelector(".root")).not.toBeNull())
  yield* Effect.promise(() => userEvent.keyboard("l"))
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
  yield* Effect.forkScoped(Screen.run(RootView, element, { actions: [Pad] }).pipe(
    Effect.provideService(Profile, { name: Effect.succeed("Ada") }), Effect.provide(memory)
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

class Clicked extends Message.make("Clicked", {}) {}
const Board = Scene.simulation({ name: "Board", model: Schema.Struct({ n: Schema.Int }) })
const BoardLogic = Board.logic({ init: () => ({ n: 0 }) })
const Mine = Scene.local({ name: "Mine", key: Player.Id, model: Schema.Struct({ clicks: Schema.Int }), messages: [Clicked] })
const MineLogic = Mine.logic({
  init: () => ({ clicks: 0 }), update: { Clicked: $ => $.evolve({ clicks: n => n + 1 }) }
})
const MineView = Screen.scene(MineLogic).make({
  view: (h, model) => h.button.attrs({ class: `mine-${h.key}` }).on("click", new Clicked()).children(String(model.clicks))
})
const BoardView = Screen.scene(BoardLogic).make({
  view: h => h.div.children(...h.seats.map(({ player }) => h.place(MineView, { key: player })))
})
const Shell = Scene.local({ name: "Shell" })
const ShellLogic = Shell.logic({ children: () => ({ board: Session.local(BoardLogic, { seats: 2 }) }) })
const ShellView = Screen.scene(ShellLogic).make({ view: h => h.div.children(h.children.board(BoardView)) })

it.live("a click in a player's own view speaks for that player", () => Effect.gen(function*() {
  const element = yield* mount
  yield* Effect.forkScoped(Effect.provide(Screen.run(ShellView, element, { seats: 2 }), memory))
  yield* until(() => expect(element.querySelector(".mine-1")).not.toBeNull())
  ;(element.querySelector(".mine-1") as HTMLElement).click()
  yield* until(() => expect(element.querySelector(".mine-1")?.textContent).toBe("1"))
  expect(element.querySelector(".mine-0")?.textContent).toBe("0")
}))

it.live("a rebind is saved, and the next run starts from it", () => Effect.gen(function*() {
  const element = yield* mount
  const saved: unknown[] = []
  const store = { load: Effect.succeed([]), save: (bindings: unknown) => Effect.sync(() => void saved.push(bindings)) }
  const Setup = Scene.local({ name: "Setup", input: { load: Pad.load } })
  const SetupLogic = Setup.logic({
    uses: [Actions.Bindings],
    press: { load: $ => $.send(Actions.Bindings, new Actions.Listen({ seat: 0, action: Pad.load.id })) }
  })
  const SetupView = Screen.scene(SetupLogic).make({
    view: h => h.p.attrs({ class: "setup" }).children(h.get(Actions.Bindings).listening ? "listening" : "idle")
  })
  yield* Effect.forkScoped(Screen.run(SetupView, element, { actions: [Pad] }).pipe(
    Effect.provideService(Actions.BindingStore, store)
  ))
  const shown = () => element.querySelector(".setup")?.textContent
  yield* until(() => expect(shown()).toBe("idle"))
  yield* Effect.promise(() => userEvent.keyboard("l"))
  yield* until(() => expect(shown()).toBe("listening"))
  yield* Effect.promise(() => userEvent.keyboard("q"))
  yield* until(() => expect(saved).toEqual([[{ action: "probe.load", sources: [Actions.key("KeyQ")], seat: 0 }]]))
}))

it.live("text typed into a field stays in the field", () => Effect.gen(function*() {
  const element = yield* mount
  const field = document.createElement("input")
  element.before(field)
  yield* Effect.addFinalizer(() => Effect.sync(() => field.remove()))
  yield* Effect.forkScoped(Screen.run(RootView, element, { actions: [Pad] }).pipe(
    Effect.provideService(Profile, { name: Effect.succeed("Ada") }), Effect.provide(memory)
  ))
  const ticks = () => Number(element.querySelector<HTMLElement>(".root")?.dataset["ticks"])
  yield* until(() => expect(ticks()).toBeGreaterThan(0))
  field.focus()
  yield* Effect.promise(() => userEvent.keyboard("lo{Backspace}"))
  // Nothing may happen, so give the scene ten more ticks to get it wrong.
  const typed = ticks()
  yield* until(() => expect(ticks()).toBeGreaterThan(typed + 10))
  expect(field.value).toBe("l")
  expect(element.querySelector(".root")?.textContent).toBe("none")
}))

const Slider = Scene.local({
  name: "Slider", input: { load: Pad.load }, model: Schema.Struct({ taps: Schema.Int })
})
const SliderLogic = Slider.logic({ init: () => ({ taps: 0 }), press: { load: $ => $.evolve({ taps: n => n + 1 }) } })
const SliderView = Screen.scene(SliderLogic).make({
  view: (h, model) => h.div(
    // `h.input` is the HTML element; a scene's actions are `h.actions`, so the two never shadow each other.
    h.input.attrs({ type: "range", id: "dial", min: "0", max: "9" }).value(String(model.taps)),
    h.output.attrs({ id: "held" }).children(h.actions.load ? "down" : "up")
  )
})

it.live("an HTML view of a scene with actions keeps the input element and reads the action beside it", () =>
  Effect.gen(function*() {
    const element = yield* mount
    yield* Effect.forkScoped(Screen.run(SliderView, element, { actions: [Pad] }).pipe(Effect.provide(memory)))
    yield* until(() => expect(element.querySelector("#dial")).not.toBeNull())
    expect(element.querySelector<HTMLInputElement>("#dial")!.type).toBe("range")
    expect(element.querySelector("#held")!.textContent).toBe("up")
    yield* Effect.promise(() => userEvent.keyboard("{l>}"))
    yield* until(() => expect(element.querySelector("#held")!.textContent).toBe("down"))
    yield* Effect.promise(() => userEvent.keyboard("{/l}"))
    yield* until(() => expect(element.querySelector("#held")!.textContent).toBe("up"))
  }))

class Remap extends Message.make("Remap") {}

it.live("a page that provides no store keeps its bindings while it is open", () => Effect.gen(function*() {
  const element = yield* mount
  const Setup = Scene.local({ name: "Setup", messages: [Remap] })
  const SetupLogic = Setup.logic({
    uses: [Actions.Bindings],
    update: {
      Remap: $ => $.send(Actions.Bindings, new Actions.Rebind({
        seat: 0, binding: { action: Pad.load.id, sources: [Actions.key("KeyQ")] }
      }))
    }
  })
  const SetupView = Screen.scene(SetupLogic).make({
    view: h => h.button.attrs({ class: "setup" }).on("click", new Remap())
      .children(h.get(Actions.Bindings).label(0, Pad.load))
  })
  yield* Effect.forkScoped(Screen.run(SetupView, element, { actions: [Pad] }))
  const button = () => element.querySelector<HTMLElement>(".setup")!
  yield* until(() => expect(button()?.textContent).toContain("L"))
  button().click()
  yield* until(() => expect(button().textContent).toContain("Q"))
}))

it.live("a page that is one game shows a renderer panel or a screen of it, with its seats, seed and props", () =>
  Effect.gen(function*() {
    const Tug = Scene.simulation({
      name: "Tug", props: Schema.Struct({ rope: Schema.Int }), model: Schema.Struct({ pull: Schema.Int, luck: Schema.Finite }),
      input: { load: Pad.load }
    })
    const TugLogic = Tug.logic({
      init: $ => ({ pull: $.props.rope, luck: $.random() }),
      press: { load: $ => $.evolve({ pull: n => n + 1 }) }
    })
    const TugScreen = Screen.scene(TugLogic).make({
      view: (h, model) => h.p.attrs({ class: "tug", "data-luck": String(model.luck) })
        .children(`${model.pull} for ${h.seats.length}`)
    })
    const TugPanel = Canvas.scene(TugLogic).make({
      size: [40, 20], view: (h, model) => h.rect("rope", { x: 0, y: 0, width: model.pull, height: 20, fill: "red" })
    })
    const html = yield* mount, painted = yield* mount
    const options = { props: { rope: 5 }, seats: 2, seed: 9 }
    yield* Effect.forkScoped(Screen.run(Screen.game(TugScreen, options), html, { actions: [Pad], seats: 2 }))
    yield* Effect.forkScoped(Screen.run(Screen.game(TugPanel, { ...options, label: "A rope" }), painted, { actions: [Pad] }))
    const shown = () => html.querySelector<HTMLElement>("main > .tug")
    yield* until(() => expect(shown()?.textContent).toBe("5 for 2"))
    yield* Effect.promise(() => userEvent.keyboard("l"))
    yield* until(() => expect(shown()?.textContent).toBe("6 for 2"))
    const seeded = Session.run(Session.local(TugLogic, options)).state.nodes[0]!.model as { readonly luck: number }
    expect(Number(shown()?.dataset["luck"])).toBe(seeded.luck)
    yield* until(() => expect(painted.querySelector("main canvas")?.getAttribute("aria-label")).toBe("A rope"))
  }))
