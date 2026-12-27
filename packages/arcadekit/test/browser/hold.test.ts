/** What a player holds with an element of the page, or with a control that is drawn on a picture. */
import { expect, it, vi } from "@effect/vitest"
import { Effect } from "effect"
import { Input, Message, Node, Player, Seat, Session } from "arcadekit"
import { Browser, Canvas, Draw2D } from "arcadekit/browser"
import { Vec2 } from "arcadekit/math"
import { UI } from "arcadekit/ui"
import { button, keyboard, mouse, opened, touch } from "../controls.ts"

const Pad = Input.actions("Hold", {
  Brake: Input.button(), Fire: Input.button(), Horn: Input.button(),
  Steer: Input.axis({ steps: 4 }), Lift: Input.axis(), Move: Input.vector({ deadZone: 0.1 })
})
const PadKeys = Input.bind(Pad, { Brake: [Input.key("Space")], Fire: [Input.pointerDown()], Horn: [], Steer: [], Lift: [], Move: { x: [], y: [] } })
interface Said {
  readonly brakes: number
  readonly fires: number
  readonly horns: number
}
/** Something in front of the page that hears the brake itself. */
class Menu extends Node.Service<Menu>()("Menu", {
  make: ({ heard }: { readonly heard: Effect.Effect<void> }) => Effect.andThen(
    Seat.anyone.capture("all"), Node.connect(Seat.anyone.pressed(Pad.Brake), () => heard))
}) {}
class Page extends Node.Service<Page>()("Page", {
  make: Effect.gen(function*() {
    yield* Draw2D.Rect.add("Field", { x: 0, y: 0, width: 400, height: 200, fill: "teal" })
    const heard = yield* Node.state<Said>({ brakes: 0, fires: 0, horns: 0 }), off = yield* Node.state(false), gone = yield* Node.state(false)
    const add = (key: keyof Said) => heard.update(now => ({ ...now, [key]: now[key] + 1 }))
    yield* Node.connect(Seat.anyone.pressed(Pad.Brake), () => add("brakes"))
    yield* Node.connect(Seat.anyone.pressed(Pad.Fire), () => add("fires"))
    yield* Node.connect(Seat.anyone.pressed(Pad.Horn), () => add("horns"))
    const now = yield* Node.state({ Brake: false, Fire: false, Horn: false, Steer: 0, Lift: 0, Move: Vec2.zero })
    yield* Node.process(Effect.flatMap(Seat.of(Seat.first).read(Pad), now.set))
    const menus = yield* Node.group("Menus", Menu)
    return { heard: heard.get, now: now.get, off, gone, open: menus.spawn({ heard: add("horns") }), close: menus.free() }
  })
}) {}
const Field = Browser.surface(Page, { size: [400, 200] })
const at = (left: number, width = 60) => `position:absolute;box-sizing:border-box;top:0;left:${left}px;width:${width}px;height:40px;margin:0;background:white`
const View = Browser.node(Page, Effect.fnUntraced(function*(h, page) {
  return h.div(
    h.viewport(Field),
    (yield* page.gone.get) ? null : h.p.attr("style", "position:absolute;top:150px").children("3"),
    h.button.key("horn").attrs({ style: at(100) + ";top:50px", id: "horn", ...h.hold(Pad.Horn) }).children("Horn"),
    (yield* page.gone.get) ? null : h.button.attrs({ style: at(0), id: "brake", ...h.hold(Pad.Brake) }).disabled(yield* page.off.get)
      .children(h.b.attr("style", "display:block;height:30px").children("Brake")),
    h.div.attrs({ style: at(100, 100), id: "wheel", ...h.hold(Pad.Steer) }).children(h.i("Wheel")),
    h.div.attrs({ style: at(220), id: "lever", ...h.hold(Pad.Lift, { along: "y" }) }),
    h.div.attrs({ style: at(320, 80) + ";top:120px;height:80px", id: "stick", ...h.hold(Pad.Move) }).children(h.i("Stick")),
    // What is in an element that holds something keeps its own click.
    h.div.attrs({ style: at(300, 100), id: "panel", tabindex: "0", ...h.hold(Pad.Brake) }).children(
      h.button.attr("style", "width:40px;height:30px").on("click", Pad.Horn).children("Horn")),
    h.button.attrs({ style: at(0) + ";top:50px", id: "both", ...h.hold(Pad.Brake) }).on("click", Pad.Horn).children("Both")
  )
}))

/** The page starts here in the window, so there is something beside it. */
const start = 50
const box = Effect.acquireRelease(Effect.sync(() => {
  const element = document.createElement("div")
  element.style.cssText = `position:fixed;left:${start}px;top:0;width:400px;height:200px`
  document.body.append(element)
  return element
}), element => Effect.sync(() => element.remove()))

const page = Effect.gen(function*() {
  const element = yield* box
  const handle = yield* Browser.attach(View, element).pipe(Effect.provide([Canvas.layer, Input.layer(PadKeys)]))
  yield* Effect.promise(() => vi.waitFor(() =>
    expect(element.querySelector<HTMLElement>("[data-arcadekit-surface]")?.style.touchAction).toBe("none")))
  const tick = Effect.orDie(handle.tick) as Effect.Effect<void>
  const then = (event: Effect.Effect<unknown>) => Effect.andThen(event, tick)
  return {
    element, tick, handle, then,
    down: (x: number, y: number) => then(mouse("mousePressed", start + x, y, 1)),
    drag: (x: number, y: number) => then(mouse("mouseMoved", start + x, y, 1)),
    up: (x: number, y: number) => then(mouse("mouseReleased", start + x, y)),
    fingers: (type: Parameters<typeof touch>[0], ...points: (readonly [id: number, x: number, y: number])[]) =>
      then(touch(type, ...points.map(([id, x, y]) => ({ id, x: start + x, y })))),
    now: () => handle.read(page => page.now), heard: () => handle.read(page => page.heard),
    set: (what: (page: Browser.RootOf<typeof View>) => Effect.Effect<void, never, any>) =>
      then(Effect.sync(() => handle.page.tree.now(what(handle.read(page => page) as never) as Effect.Effect<void>)))
  }
})

it.live("a button holds its action until the mouse lifts, wherever it went, and the game does not hear that mouse", () => Effect.gen(function*() {
  const { down, drag, heard, now, tick, up } = yield* page
  yield* down(30, 15)
  expect(now()).toMatchObject({ Brake: true, Fire: false })
  yield* tick
  yield* drag(200, 150)
  expect(now()).toMatchObject({ Brake: true, Fire: false })
  yield* up(200, 150)
  expect(now().Brake).toBe(false)
  expect(heard()).toEqual({ brakes: 1, fires: 0, horns: 0 })
  // One that slides onto it holds nothing.
  yield* down(200, 150)
  yield* drag(30, 15)
  expect(now()).toMatchObject({ Brake: false, Fire: true })
  yield* up(30, 15)
  expect(heard()).toEqual({ brakes: 1, fires: 1, horns: 0 })
}))

it.live("each finger holds its own, and none of them scrolls the page", () => Effect.gen(function*() {
  const { element, fingers, heard, now } = yield* page
  yield* fingers("touchStart", [1, 30, 15])
  yield* fingers("touchStart", [1, 30, 15], [2, 200, 150], [3, 150, 20])
  expect(now()).toMatchObject({ Brake: true, Fire: true, Steer: 0 })
  yield* fingers("touchMove", [1, 30, 150], [2, 200, 150], [3, 175, 20])
  expect(now()).toMatchObject({ Brake: true, Fire: true, Steer: 0.5 })
  yield* fingers("touchEnd")
  expect(now()).toMatchObject({ Brake: false, Fire: false, Steer: 0 })
  expect(heard()).toEqual({ brakes: 1, fires: 1, horns: 0 })
  for (const id of ["brake", "wheel"]) expect(getComputedStyle(element.querySelector(`#${id}`)!).touchAction).toBe("none")
}))

it.live("an axis stands where the pointer is across its element", () => Effect.gen(function*() {
  const { down, drag, now, up } = yield* page
  yield* down(100 + 25, 20)
  expect(now().Steer).toBe(-0.5)
  yield* drag(100 + 75, 180)
  expect(now().Steer).toBe(0.5)
  yield* drag(390, 180)
  expect(now()).toMatchObject({ Steer: 1, Lift: 0, Fire: false })
  yield* up(390, 180)
  expect(now().Steer).toBe(0)
  yield* down(240, 30)
  expect(now()).toMatchObject({ Steer: 0, Lift: 0.5 })
  yield* up(240, 30)
}))

it.live("a stick points from its middle to the pointer, and no further than its edge", () => Effect.gen(function*() {
  const { down, drag, now, up } = yield* page, unit = Math.SQRT1_2
  // Its middle is at 360, 160, and its edge 40 pixels away.
  yield* down(360, 162)
  expect(now()).toMatchObject({ Move: { x: 0, y: 0 }, Fire: false })
  yield* drag(382, 160)
  expect(now().Move.x).toBeCloseTo(0.5)
  expect(now().Move.y).toBe(0)
  yield* drag(400, 200)
  expect(now().Move.x).toBeCloseTo(unit)
  expect(now().Move.y).toBeCloseTo(unit)
  // Far outside it still points the way to the pointer.
  yield* drag(60, 60)
  expect(now().Move.x).toBeCloseTo(-300 / Math.hypot(300, 100))
  expect(now().Move.y).toBeCloseTo(-100 / Math.hypot(300, 100))
  yield* up(60, 60)
  expect(now()).toMatchObject({ Move: { x: 0, y: 0 }, Fire: false })
}))

it.live("Space and Enter hold a button that has the focus, and press it once", () => Effect.gen(function*() {
  const { element, heard, now, then, tick } = yield* page
  for (const [id, key] of [["brake", "{ >}"], ["brake", "{Enter>}"], ["panel", "{Enter>}"]] as const) {
    const before = heard().brakes
    element.querySelector<HTMLElement>(`#${id}`)!.focus()
    // Space is also the key of the brake.
    yield* then(keyboard(key))
    yield* tick
    expect(now().Brake).toBe(true)
    yield* then(keyboard(key.replace(">", "").replace("{", "{/")))
    yield* tick
    expect(now().Brake).toBe(false)
    expect(heard().brakes).toBe(before + 1)
  }
  // A screen reader clicks, without a pointer or a key.
  yield* then(Effect.sync(() => element.querySelector<HTMLElement>("#brake")!.click()))
  expect(heard().brakes).toBe(4)
  yield* tick
  expect(now().Brake).toBe(false)
}))

it.live("a button that holds an action and hears a click gets one of each, however it is used", () => Effect.gen(function*() {
  const { down, element, heard, now, then, tick, up } = yield* page, button = element.querySelector<HTMLElement>("#both")!
  for (const [count, key] of [[1, " "], [2, "Enter"]] as const) {
    button.focus()
    yield* then(keyboard(`{${key}>}`))
    expect(now().Brake).toBe(true)
    expect(heard()).toEqual({ brakes: count, fires: 0, horns: count - 1 })
    yield* then(keyboard(`{/${key}}`))
    yield* tick
    expect(now().Brake).toBe(false)
    expect(heard()).toEqual({ brakes: count, fires: 0, horns: count })
  }
  yield* then(Effect.sync(() => button.click()))
  expect(heard()).toEqual({ brakes: 3, fires: 0, horns: 3 })
  yield* down(30, 70)
  expect(heard()).toEqual({ brakes: 4, fires: 0, horns: 3 })
  yield* up(30, 70)
  expect(heard()).toEqual({ brakes: 4, fires: 0, horns: 4 })
}))

it.live("what is in an element that holds an action keeps its own click", () => Effect.gen(function*() {
  const { down, heard, now, up } = yield* page
  yield* down(320, 15)
  expect(now().Brake).toBe(false)
  yield* up(320, 15)
  expect(heard()).toEqual({ brakes: 0, fires: 0, horns: 1 })
  yield* down(380, 15)
  expect(now().Brake).toBe(true)
  yield* up(380, 15)
}))

it.live.each([["disabled", "off"], ["gone", "gone"]] as const)("a button that is %s lets go", ([, what]) => Effect.gen(function*() {
  const { down, element, heard, now, set, tick, up } = yield* page
  yield* down(30, 15)
  expect(now().Brake).toBe(true)
  // The page draws what a tick left a moment later, and the tick after that lets go.
  const shown = (there: boolean) => Effect.andThen(
    Effect.promise(() => vi.waitFor(() => expect(element.querySelector("#brake:enabled") !== null).toBe(there))), tick)
  yield* set(page => page[what].set(true))
  yield* shown(false)
  expect(now().Brake).toBe(false)
  yield* set(page => page[what].set(false))
  yield* shown(true)
  expect(now().Brake).toBe(false)
  yield* up(30, 15)
  if (what === "off") {
    yield* set(page => page.off.set(true))
    yield* shown(false)
    yield* down(30, 15)
    expect(now().Brake).toBe(false)
    yield* up(30, 15)
  }
  expect(heard().brakes).toBe(1)
}))

it.live("a button with a key is held on when what was before it is gone", () => Effect.gen(function*() {
  const { down, element, now, set, tick, up } = yield* page
  yield* down(120, 70)
  expect(now().Horn).toBe(true)
  yield* set(page => page.gone.set(true))
  yield* Effect.promise(() => vi.waitFor(() => expect(element.querySelector("#brake")).toBe(null)))
  yield* tick
  expect(now().Horn).toBe(true)
  yield* up(120, 70)
  expect(now().Horn).toBe(false)
}))

it.live("nothing behind a menu holds an action, not even for the menu", () => Effect.gen(function*() {
  const { down, heard, now, set, tick, up } = yield* page
  yield* down(30, 15)
  expect(now().Brake).toBe(true)
  yield* set(page => page.open)
  yield* tick
  expect(now().Brake).toBe(false)
  yield* set(page => page.close)
  yield* tick
  // The finger has to lift first, as after a key that the menu took.
  expect(now().Brake).toBe(false)
  yield* up(30, 15)
  yield* set(page => page.open)
  yield* tick
  yield* down(30, 15)
  yield* tick
  yield* up(30, 15)
  expect(heard()).toEqual({ brakes: 1, fires: 0, horns: 0 })
}))

it.live("everything is let go when the window loses the focus", () => Effect.gen(function*() {
  const { down, drag, now, then, up } = yield* page
  yield* down(30, 15)
  yield* then(Effect.sync(() => window.dispatchEvent(new Event("blur"))))
  expect(now().Brake).toBe(false)
  yield* drag(40, 15)
  expect(now().Brake).toBe(false)
  yield* up(40, 15)
}))

const Drive = Input.actions("Drive", { Gas: Input.button() })
const DriveKeys = Input.bind(Drive, { Gas: [] })
class Go extends Message.make("Go") {}
class Car extends Node.Service<Car>()("Car", {
  make: Effect.gen(function*() {
    const far = yield* Node.state(0), { id } = yield* Player.Me
    yield* Node.connect(Input.pressed(Drive.Gas), () => Node.announce(new Go()))
    yield* Node.process(Effect.flatMap(Input.read(Drive), ({ Gas }) => far.update(n => n + Number(Gas))))
    return { far: far.get, id }
  })
}) {}
class Road extends Node.Service<Road>()("Road", {
  make: Effect.map(Player.each("Cars", Car), cars => ({ cars: cars.all }))
}) {}
const RoadGame = Node.simulation(Road, { input: [Drive], emits: [Go], players: 2 })
class Lobby extends Node.Service<Lobby>()("Lobby", {
  make: Effect.map(Session.add("Match", RoadGame), match => ({ match }))
}) {}
const CarView = Browser.node(Car, (h, car) => h.button.attrs({ style: at(car.id === "1" ? 100 : 0), ...h.hold(Drive.Gas) }).children("Gas"))
const RoadView = Browser.node(Road, h => h.div(...h.nodes(CarView)))
const LobbyView = Browser.node(Lobby, (h, { match }) => h.main(h.session(match, RoadView)))

it.live("a button in the branch of a player holds the action for that player", () => Effect.gen(function*() {
  const element = yield* box, handle = yield* Browser.attach(LobbyView, element).pipe(Effect.provide(Input.layerSeats([{ controls: [DriveKeys] }, { controls: [DriveKeys] }])))
  const cars = () => handle.read(({ match }) => Effect.map(match.predicted(road => Effect.flatMap(road.cars, cars => Effect.all(cars.map(car => car.far)))), found => found))
  const ticks = (count: number) => Effect.forEach(Array.from({ length: count }), () => handle.tick, { discard: true })
  yield* ticks(2)
  yield* mouse("mousePressed", start + 130, 15, 1)
  yield* ticks(5)
  yield* mouse("mouseReleased", start + 130, 15)
  yield* ticks(3)
  expect(cars()).toMatchObject({ value: [0, 5] })
}))

// ---------------------------------------------------------------------------------------------------------------------
// Drawn on a picture, which has half as many units as pixels here
// ---------------------------------------------------------------------------------------------------------------------

const corner = { align: { x: "start", y: "start" }, minWidth: 60, maxWidth: 60, minHeight: 30, maxHeight: 30, padding: 0 } as const
const drawn = (input: readonly Input.Bound[] = [PadKeys, UI.DefaultKeys]) => Effect.gen(function*() {
  let brake = false, steer = 0, brakes = 0, move = Vec2.zero
  const set: { off?: Effect.Effect<void> } = {}
  const made = yield* opened(log => Effect.gen(function*() {
    const off = yield* Node.state(false), handle = { on: false }
    set.off = off.set(true)
    yield* button(log, "Brake", { ...corner, hold: Pad.Brake, disabled: off.get })
    yield* Node.box("Wheel", UI.control({
      role: "image", label: "Wheel", hold: Pad.Steer, size: { width: 80, height: 30 }, align: { x: "end", y: "start" }
    }), Effect.void)
    yield* Node.box("Stick", UI.control({
      role: "image", label: "Stick", hold: Pad.Move, size: { width: 40, height: 40 }, align: { x: "end", y: "end" }
    }), Effect.void)
    yield* Node.connect(Seat.anyone.pressed(Pad.Brake), () => Effect.sync(() => void brakes++))
    yield* Node.process(Effect.map(Seat.of(Seat.first).read(Pad), now => {
      move = now.Move
      brake = now.Brake
      steer = now.Steer
    }))
    return handle
  }), input)
  return { ...made, brake: () => brake, steer: () => steer, move: () => move, brakes: () => brakes, off: Effect.sync(() => made.handle.page.tree.now(set.off!)) }
})

it.live("a drawn button holds its action until the pointer lifts, and then it was used", () => Effect.gen(function*() {
  const { brake, brakes, frame, log } = yield* drawn()
  yield* mouse("mousePressed", 60, 30, 1)
  yield* frame
  expect(brake()).toBe(true)
  yield* mouse("mouseMoved", 200, 150, 1)
  yield* frame
  expect(brake()).toBe(true)
  yield* mouse("mouseReleased", 200, 150)
  yield* frame
  expect(brake()).toBe(false)
  // It was let go somewhere else.
  expect(log).toEqual([])
  yield* touch("touchStart", { id: 1, x: 60, y: 30 })
  yield* frame
  yield* touch("touchMove", { id: 1, x: 60, y: 90 })
  yield* frame
  expect(brake()).toBe(true)
  yield* touch("touchMove", { id: 1, x: 60, y: 30 })
  yield* touch("touchEnd")
  yield* frame
  yield* frame
  expect(brake()).toBe(false)
  expect(log).toEqual(["Brake"])
  expect(brakes()).toBe(2)
}))

it.live("a finger on a drawn button in a list holds it, and does not scroll the list", () => Effect.gen(function*() {
  let brake = false
  const { frame, named } = yield* opened(log => Effect.gen(function*() {
    yield* UI.Scroll.add("List", { label: "List", padding: 0, minWidth: 100, align: { x: "start" } }, UI.Column.add("Rows", { gap: 0 }, Effect.all([
      button(log, "Brake", { minHeight: 60, hold: Pad.Brake }), button(log, "Low", { minHeight: 200 })
    ], { discard: true })))
    yield* Node.process(Effect.map(Seat.of(Seat.first).read(Pad), now => { brake = now.Brake }))
  }), [PadKeys, UI.DefaultKeys])
  const top = () => named("Brake").getBoundingClientRect().top, was = top()
  yield* touch("touchStart", { id: 1, x: 60, y: 100 })
  yield* frame
  yield* touch("touchMove", { id: 1, x: 60, y: 30 })
  yield* frame
  yield* frame
  expect(brake).toBe(true)
  expect(top()).toBe(was)
  yield* touch("touchEnd")
  yield* frame
  yield* frame
  expect(brake).toBe(false)
}))

it.live("HTML on the canvas holds an action too, and the game does not hear its pointer", () => Effect.gen(function*() {
  let brake = false
  const { find, frame, log } = yield* opened(log => Effect.gen(function*() {
    yield* button(log, "Other", { align: { x: "end", y: "end" } })
    yield* UI.Html.add("Pedals", { minWidth: 100, minHeight: 50, align: { x: "start", y: "start" } }, h =>
      h.button.attrs({ id: "pedal", style: "width:80px;height:40px", ...h.hold(Pad.Brake) }).children("Brake"))
    yield* Node.process(Effect.map(Seat.of(Seat.first).read(Pad), now => { brake = now.Brake }))
  }))
  yield* Effect.promise(() => vi.waitFor(() => expect(find("#pedal")).not.toBeNull()))
  yield* frame
  const { left, top } = find("#pedal").getBoundingClientRect()
  yield* mouse("mousePressed", left + 20, top + 10, 1)
  yield* frame
  yield* frame
  expect(brake).toBe(true)
  yield* mouse("mouseReleased", left + 20, top + 10)
  yield* frame
  yield* frame
  expect(brake).toBe(false)
  expect(log).toEqual([])
}))

it.live("a drawn stick holds a vector", () => Effect.gen(function*() {
  const { frame, move } = yield* drawn(), unit = Math.SQRT1_2
  // Its middle is at 360, 160.
  yield* mouse("mousePressed", 360, 182, 1)
  yield* frame
  expect(move().x).toBe(0)
  expect(move().y).toBeCloseTo(0.5)
  yield* mouse("mouseMoved", 260, 60, 1)
  yield* frame
  expect(move().x).toBeCloseTo(-unit)
  expect(move().y).toBeCloseTo(-unit)
  yield* mouse("mouseReleased", 260, 60)
  yield* frame
  expect(move()).toEqual({ x: 0, y: 0 })
}))

it.live("a drawn wheel holds an axis", () => Effect.gen(function*() {
  const { frame, steer } = yield* drawn()
  // From 240 to 400 pixels.
  yield* mouse("mousePressed", 360, 30, 1)
  yield* frame
  expect(steer()).toBe(0.5)
  yield* mouse("mouseMoved", 280, 150, 1)
  yield* frame
  expect(steer()).toBe(-0.5)
  yield* mouse("mouseReleased", 280, 150)
  yield* frame
  expect(steer()).toBe(0)
}))

for (const [how, input] of [["the keys of the controls", [PadKeys, UI.DefaultKeys]], ["those of the browser", [PadKeys]]] as const) {
  it.live(`Enter holds a drawn button that has the focus, by ${how}`, () => Effect.gen(function*() {
    const { brake, brakes, frame, named } = yield* drawn(input)
    named("Brake").focus()
    yield* frame
    yield* keyboard("{Enter>}")
    yield* frame
    yield* frame
    expect(brake()).toBe(true)
    yield* frame
    expect(brake()).toBe(true)
    yield* keyboard("{/Enter}")
    yield* frame
    yield* frame
    expect(brake()).toBe(false)
    expect(brakes()).toBe(1)
    named("Brake").click()
    yield* frame
    yield* frame
    expect(brakes()).toBe(2)
    expect(brake()).toBe(false)
  }))
}

it.live("a drawn button that is disabled lets go", () => Effect.gen(function*() {
  const { brake, frame, off } = yield* drawn()
  yield* mouse("mousePressed", 60, 30, 1)
  yield* frame
  expect(brake()).toBe(true)
  yield* off
  yield* frame
  yield* frame
  yield* frame
  expect(brake()).toBe(false)
  yield* mouse("mouseReleased", 60, 30)
}))
