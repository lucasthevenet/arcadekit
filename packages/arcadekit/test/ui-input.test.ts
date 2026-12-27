/** What players do with controls: the focus, the keys that use it, and a press that belongs to a control. */
import { Effect } from "effect"
import { describe, expect, it } from "vitest"
import { Input, Node, Player, Seat, Session } from "arcadekit"
import { Browser, Canvas } from "arcadekit/browser"
import { Story } from "arcadekit/testing"
import { UI } from "arcadekit/ui"

type Inside = Effect.Effect<unknown, never, any>
const size = [400, 300] as const
const Pad = Input.actions("Pad", {
  Fire: Input.button(), Up: Input.button(), Down: Input.button(),
  Give: Input.button()
})
const PadKeys = Input.bind(Pad, {
  Fire: [Input.key("Space")],
  Up: [Input.key("ArrowUp")],
  Down: [Input.key("ArrowDown")],
  Give: []
})

/** A page whose node does this in its `make`, with what it wrote down. */
const opened = (make: (log: string[]) => Inside, seats: 1 | 2 = 1) => Effect.gen(function*() {
  const log: string[] = []
  class Page extends Node.Service<Page>()("Page", { make: () => Effect.asVoid(make(log)) as Effect.Effect<void> }) {}
  const view = Browser.surface(Page, { size }), own = { controls: [PadKeys, UI.DefaultKeys] }
  const story = yield* Story.run(view).pipe(Effect.provide(seats === 1 ? Input.layerSeats([own]) : Input.layerSeats([own, own])))
  const ui = story.ui(view)
  return {
    log, story, ui, view, press: (action: keyof typeof UI.Keys, player = 0) => story.press(player, UI.Keys[action]),
    tap: (role: UI.Settled["role"], name: string) => Effect.flatMap(ui.find(role, name), found => found.tap)
  }
})
const run = <A>(test: Effect.Effect<A, unknown, any>) =>
  Effect.runPromise(test.pipe(Effect.provide(Canvas.layer), Effect.scoped) as Effect.Effect<A>)
const list = (...all: readonly Inside[]) => Effect.all(all, { discard: true })
/** A button that writes down who used it. */
const button = (log: string[], name: string, props: Partial<UI.ButtonProps> = {}, inside?: Inside) => Effect.gen(function*() {
  const made = yield* UI.Button.add(name, { label: name, ...props }, inside)
  yield* Node.connect(made.pressed, player => Effect.sync(() => void log.push(`${name} by ${player}`)))
  return made
}) as Effect.Effect<Pick<UI.Handle, "now" | "pressed" | "focus">, never, any>
const menu = (make: Inside, what: "all" | readonly [typeof UI.Keys] = [UI.Keys]) => Effect.andThen(Player.anyone.capture(what), make)

describe("a pointer", () => {
  it("uses the control it was pressed and let go on", () => run(Effect.gen(function*() {
    const { log, tap, ui } = yield* opened(log => UI.Column.add("All", {}, list(
      button(log, "Play"), button(log, "Off", { disabled: true }), button(log, "Drawn", {}, UI.Label.add("Icon", { text: "*" }))
    )))
    yield* tap("button", "Play")
    yield* tap("button", "Off")
    yield* tap("button", "Drawn")
    expect(log).toEqual(["Play by 0", "Drawn by 0"])
    expect((yield* ui.find("button", "Off")).now).toEqual({ focused: false, hovered: false, held: false, disabled: true })
  })))

  it("uses a control in the branch of a seat for that seat", () => run(Effect.gen(function*() {
    const { log, tap } = yield* opened(log => {
      class Panel extends Node.Service<Panel>()("Panel", {
        make: () => Effect.flatMap(Seat.Me, ({ id }) => button(log, `Ready ${id}`)) as Effect.Effect<any, never, Seat.Me>
      }) {}
      return UI.Column.add("All", {}, Seat.each("Panels", Panel))
    }, 2)
    yield* tap("button", "Ready 1")
    yield* tap("button", "Ready 0")
    expect(log).toEqual(["Ready 1 by 1", "Ready 0 by 0"])
  })))

  it("on a button that holds an action holds it for the player who uses it", () => run(Effect.gen(function*() {
    const { log, press, story, tap } = yield* opened(log => {
      class Panel extends Node.Service<Panel>()("Panel", {
        make: () => Effect.gen(function*() {
          const { id } = yield* Seat.Me
          yield* button(log, `Give ${id}`, { hold: Pad.Give })
          yield* Node.connect(Input.pressed(Pad.Give), () => Effect.sync(() => void log.push(`given by ${id}`)))
        }) as Effect.Effect<void, never, Seat.Me>
      }) {}
      return UI.Column.add("All", {}, list(button(log, "Both", { hold: Pad.Give }), Seat.each("Panels", Panel), Seat.anyone.capture([UI.Keys])))
    }, 2)
    yield* tap("button", "Give 1")
    yield* story.tick(1)
    expect(log.toSorted()).toEqual(["Give 1 by 1", "given by 1"])
    log.length = 0
    yield* press("Accept")
    yield* story.tick(1)
    // It is the button of the second player, whoever uses it.
    expect(log.toSorted()).toEqual(["Give 1 by 0", "given by 1"])
    // One that belongs to nobody is held for the player of the key.
    yield* tap("button", "Both")
    yield* story.tick(1)
    log.length = 0
    yield* press("Accept", 1)
    yield* story.tick(1)
    expect(log.toSorted()).toEqual(["Both by 1", "given by 1"])
  })))

  it("is on one that cannot be used, which is dimmed with what is in it", () => run(Effect.gen(function*() {
    const faded = (skins: Partial<UI.Skins> = {}) => Effect.gen(function*() {
      const { story, view } = yield* opened(log => UI.Column.add("All", {}, Effect.gen(function*() {
        const off = yield* Node.state(true)
        yield* button(log, "Off", { disabled: off.get, skins })
        yield* UI.Slider.add("Level", { label: "Level", value: { get: Effect.succeed(0.5), set: () => Effect.void }, disabled: off.get })
      })))
      return (story.paint(view) as readonly Canvas.Node[]).flatMap(function all(node): number[] {
        return node._tag !== "Group" ? [] : [...node.opacity === undefined || node.opacity === 1 ? [] : [node.opacity], ...node.children.flatMap(all)]
      }).length
    })
    // The skin and the label of the button, and the two parts and the knob of the slider.
    expect(yield* faded()).toBe(5)
    expect(yield* faded({ disabled: { fill: "gray" } })).toBe(3)
  })))

  it("does not go through what has something behind it", () => run(Effect.gen(function*() {
    const cover = yield* opened(log => UI.Stack.add("All", {}, list(button(log, "Under"), UI.Stack.add("Panel", { skin: "panel", label: "Panel" }, Effect.void))))
    expect(String(yield* Effect.exit(cover.tap("button", "Under")))).toContain('A press on button "Under" lands on group "Panel"')
    const open = yield* opened(log => UI.Stack.add("All", {}, list(button(log, "Under"), UI.Stack.add("Glass", { label: "Glass" }, Effect.void))))
    yield* open.tap("button", "Under")
    expect(open.log).toEqual(["Under by 0"])
  })))

  it("does nothing outside of what captures everything", () => run(Effect.gen(function*() {
    const { log, tap, story } = yield* opened(log => Effect.gen(function*() {
      const open = yield* Node.state(true)
      yield* button(log, "Pause", { align: { x: "start", y: "start" } })
      class Menu extends Node.Service<Menu>()("Menu", {
        make: () => menu(Effect.gen(function*() {
          const on = yield* button(log, "Go on", { align: { x: "end", y: "end" } })
          yield* Node.connect(on.pressed, () => Node.free)
        }), "all") as Effect.Effect<void>
      }) {}
      const menus = yield* Node.group("Menus", Menu)
      yield* menus.spawn()
      return open
    }))
    yield* tap("button", "Pause")
    expect(log).toEqual([])
    yield* tap("button", "Go on")
    yield* story.tick()
    yield* tap("button", "Pause")
    expect(log).toEqual(["Go on by 0", "Pause by 0"])
  })))
})

describe("the focus", () => {
  it("starts at the first control of what holds the keys, and moves to the nearest one that way", () => run(Effect.gen(function*() {
    const { log, ui, press, story } = yield* opened(log => menu(UI.Column.add("All", {}, list(
      UI.Label.add("Title", { text: "Title" }), button(log, "Top"),
      UI.Row.add("Row", {}, list(button(log, "Left", { grow: 1 }), button(log, "Off", { disabled: true, grow: 1 }), button(log, "Right", { grow: 1 }))),
      button(log, "Bottom", { align: { x: "end" } })
    ))))
    const way = function*(...keys: readonly (keyof typeof UI.Keys)[]) {
      const all: (string | undefined)[] = []
      for (const key of keys) {
        yield* press(key)
        all.push(yield* ui.focused)
      }
      return all
    }
    yield* story.tick()
    expect(yield* ui.focused).toBe("Top")
    expect(yield* Effect.gen(() => way("Up", "Down", "Right", "Right", "Down", "Up", "Left", "Up")))
      .toEqual(["Top", "Left", "Right", "Right", "Bottom", "Right", "Left", "Top"])
    yield* press("Accept")
    expect(log).toEqual(["Top by 0"])
  })))

  it("rather goes far straight on than near and to the side", () => run(Effect.gen(function*() {
    const { ui, press } = yield* opened(log => menu(list(
      button(log, "Here", { align: { x: "start", y: "start" } }), button(log, "Aside", { align: { x: "end", y: "center" } }),
      button(log, "Below", { align: { x: "start", y: "end" } })
    )))
    yield* press("Down")
    expect(yield* ui.focused).toBe("Below")
  })))

  it("is not moved by keys when nothing holds them, and what has it takes them from the game", () => run(Effect.gen(function*() {
    const { log, ui, story } = yield* opened(log => Effect.gen(function*() {
      const pause = yield* button(log, "Pause", { align: { y: "start" } })
      yield* button(log, "Other", { align: { y: "end" } })
      yield* Node.connect(Player.anyone.pressed(Pad.Give), () => pause.focus)
      yield* Node.connect(Player.anyone.pressed(Pad.Fire), () => Effect.sync(() => void log.push("fire")))
      yield* Node.connect(Player.anyone.pressed(Pad.Down), () => Effect.sync(() => void log.push("down")))
    }))
    yield* story.tap(0, Input.key("ArrowDown"))
    yield* story.tap(0, Input.key("Space"))
    expect(yield* ui.focused).toBe(undefined)
    expect(log.splice(0)).toEqual(["down", "fire"])
    yield* story.press(0, Pad.Give)
    expect(yield* ui.focused).toBe("Pause")
    yield* story.tap(0, Input.key("ArrowDown"))
    yield* story.tap(0, Input.key("Space"))
    expect(yield* ui.focused).toBe("Pause")
    expect(log).toEqual(["down", "Pause by 0"])
  })))

  it("takes the keys of a menu from the game under it, and gives them back", () => run(Effect.gen(function*() {
    const heard: string[] = []
    class Ship extends Node.Service<Ship>()("Ship", {
      make: Effect.fnUntraced(function*() {
        yield* Node.connect(Player.anyone.pressed(Pad.Fire), () => Effect.sync(() => void heard.push("fire")))
        yield* Node.connect(Player.anyone.pressed(Pad.Up), () => Effect.sync(() => void heard.push("up")))
      })
    }) {}
    const { log, ui, story } = yield* opened(log => Effect.gen(function*() {
      yield* Session.add("Match", Node.simulation(Ship, { input: [Pad] }))
      class Menu extends Node.Service<Menu>()("Menu", {
        make: () => menu(UI.Column.add("All", {}, Effect.gen(function*() {
          yield* button(log, "Stay")
          const leave = yield* button(log, "Leave")
          yield* leave.focus
          yield* Node.connect(leave.pressed, () => Node.free)
        }))) as Effect.Effect<void>
      }) {}
      const menus = yield* Node.group("Menus", Menu)
      yield* menus.spawn()
    }))
    yield* story.tick()
    // It asked for the focus while it was made, so the first one does not get it.
    expect(yield* ui.focused).toBe("Leave")
    yield* story.tap(0, Input.key("ArrowUp"))
    expect(yield* ui.focused).toBe("Stay")
    yield* story.press(0, UI.Keys.Down)
    yield* story.tap(0, Input.key("Space"))
    expect(log).toEqual(["Leave by 0"])
    expect(heard).toEqual([])
    yield* story.tap(0, Input.key("Space"))
    yield* story.tap(0, Input.key("ArrowUp"))
    expect(heard.toSorted()).toEqual(["fire", "up"])
  })))

  it("goes to what asked for it in a menu that opens later", () => run(Effect.gen(function*() {
    const { ui, story } = yield* opened(log => Effect.gen(function*() {
      class Menu extends Node.Service<Menu>()("Menu", {
        make: () => menu(UI.Column.add("All", {}, Effect.gen(function*() {
          yield* button(log, "First")
          yield* (yield* button(log, "Asked")).focus
        }))) as Effect.Effect<void>
      }) {}
      const menus = yield* Node.group("Menus", Menu)
      yield* Node.connect(Player.anyone.pressed(Pad.Give), () => menus.spawn())
      yield* button(log, "Open")
    }))
    yield* story.press(0, Pad.Give)
    expect(yield* ui.focused).toBe("Asked")
  })))

  it("goes on near the control that is gone, and comes back to where it was", () => run(Effect.gen(function*() {
    const { ui, press, story, tap } = yield* opened(log => Effect.gen(function*() {
      const here = yield* Node.state(true)
      class Over extends Node.Service<Over>()("Over", {
        make: () => menu(Effect.gen(function*() {
          const close = yield* button(log, "Close", { align: { x: "end", y: "end" } })
          yield* Node.connect(close.pressed, () => Node.free)
        }), "all") as Effect.Effect<void>
      }) {}
      const over = yield* Node.group("Over", Over)
      yield* menu(UI.Column.add("All", {}, Effect.gen(function*() {
        yield* button(log, "One")
        const two = yield* button(log, "Two", { visible: here.get })
        yield* button(log, "Three")
        const four = yield* button(log, "Four")
        yield* Node.connect(two.pressed, () => here.set(false))
        yield* Node.connect(four.pressed, () => over.spawn())
      })))
    }))
    yield* press("Down")
    yield* press("Accept")
    yield* story.tick()
    // The third one has moved up to where the second one was.
    expect(yield* ui.focused).toBe("Three")
    yield* tap("button", "Four")
    yield* story.tick()
    expect(yield* ui.focused).toBe("Close")
    yield* press("Accept")
    yield* story.tick()
    expect(yield* ui.focused).toBe("Four")
  })))

  it("is moved by the player whose keys are held back, and by nobody else", () => run(Effect.gen(function*() {
    const { log, ui, press } = yield* opened(log => Effect.andThen(Player.of(Player.Id.make("1")).capture([UI.Keys]),
      UI.Column.add("All", {}, list(button(log, "One"), button(log, "Two")))), 2)
    yield* press("Down", 0)
    yield* press("Accept", 0)
    expect([yield* ui.focused, ...log]).toEqual(["One"])
    yield* press("Down", 1)
    yield* press("Accept", 1)
    expect([yield* ui.focused, ...log]).toEqual(["Two", "Two by 1"])
  })))

  it("shows for a player with keys, and not after a tap", () => run(Effect.gen(function*() {
    const { ui, view, press, story, tap } = yield* opened(log => menu(UI.Column.add("All", { gap: 10 }, list(button(log, "One"), button(log, "Two")))))
    const rings = () => (story.paint(view) as readonly Canvas.Node[]).flatMap(function all(node): Canvas.Node[] {
      return node._tag === "Group" ? node.children.flatMap(all) : node._tag === "Rect" && node.fill === "transparent" ? [node] : []
    })
    expect(rings()).toHaveLength(1)
    expect(rings()[0]).toMatchObject({ x: -4, y: -4, width: 408, stroke: { width: 2 } })
    expect((yield* ui.find("button", "One")).now.focused).toBe(true)
    yield* tap("button", "Two")
    expect(yield* ui.focused).toBe("Two")
    expect(rings()).toEqual([])
    expect((yield* ui.find("button", "Two")).now.focused).toBe(false)
    yield* press("Up")
    expect(rings()).toHaveLength(1)
    yield* story.hold(0, UI.Keys.Accept, true)
    yield* story.tick()
    expect((yield* ui.find("button", "One")).now).toMatchObject({ focused: true, held: true })
    yield* story.hold(0, UI.Keys.Accept, false)
    yield* story.tick()
    expect((yield* ui.find("button", "One")).now.held).toBe(false)
  })))
})

describe("a slider", () => {
  const sliders = (props: Partial<UI.SliderProps> = {}) => opened(log => menu(UI.Column.add("All", { align: { y: "start" } }, Effect.gen(function*() {
    const state = yield* Node.state(0.5)
    const value: UI.Value<number> = { get: state.get, set: to => Effect.andThen(Effect.sync(() => void log.push(String(to))), state.set(to)) }
    yield* UI.Slider.add("Volume", { label: "Volume", value, ...props })
    yield* button(log, "Done")
  }))))

  it("is set by keys in steps, and never beyond its ends", () => run(Effect.gen(function*() {
    const { log, ui, press } = yield* sliders({ min: 0.3, max: 0.7, step: 0.1 })
    for (const key of ["Right", "Right", "Right", "Left", "Accept"] as const) yield* press(key)
    expect(log).toEqual(["0.6", "0.7", "0.6"])
    expect(yield* ui.find("slider", "Volume")).toMatchObject({ value: 0.6 })
    yield* press("Down")
    expect(yield* ui.focused).toBe("Done")
    yield* press("Left")
    expect(log).toHaveLength(3)
    const free = yield* sliders()
    yield* free.press("Right")
    expect(free.log).toEqual(["0.55"])
    const off = yield* sliders({ disabled: true })
    expect(yield* off.ui.focused).toBe("Done")
    yield* off.tap("slider", "Volume")
    expect(off.log).toEqual([])
  })))

  it("goes to where a pointer presses", () => run(Effect.gen(function*() {
    // Its knob is 18 wide, so the value goes from 9 to 91.
    const { log, tap, ui } = yield* sliders({ max: 82, maxWidth: 100, align: { x: "start" } })
    expect((yield* ui.find("slider", "Volume")).rect).toMatchObject({ x: 0, width: 100, height: 20 })
    yield* tap("slider", "Volume")
    expect(log).toEqual(["41"])
  })))

  it("refuses a range that is none", () => run(Effect.gen(function*() {
    for (const props of [{ min: 1, max: 1 }, { max: Infinity }, { step: 0 }]) {
      expect(String(yield* Effect.exit(sliders(props)))).toContain("Invalid")
    }
  })))
})
