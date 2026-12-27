/** What the types of controls refuse. A line under `@ts-expect-error` that starts to compile fails this. */
import { Context, Effect } from "effect"
import { Input, Message, Node, Session } from "arcadekit"
import { Browser, Canvas } from "arcadekit/browser"
import { UI } from "arcadekit/ui"

const Drive = Input.actions("Drive", { Brake: Input.button([]), Steer: Input.axis([]) })
class Honk extends Message.player("Honk") {}
class Row extends Node.Service<Row>()("Row", {
  make: (room: Node.Reading<{ readonly id: string }>) => UI.Label.add("Text", { text: Effect.map(room, ({ id }) => id) })
}) {}
class Shop extends Context.Service<Shop, { readonly buy: Effect.Effect<void>; readonly name: string }>()("Shop") {}
class Stall extends Node.Service<Stall>()("Stall", {
  make: () => UI.Html.add("Sign", {}, h => Effect.map(Shop, ({ name }) => h.p(name)))
}) {}
export const mistakes = Effect.gen(function*() {
  // @ts-expect-error A picture has a name, or says with `null` that it only decorates.
  yield* UI.TextureRect.add("Logo", { image: undefined })
  // @ts-expect-error Decoration cannot have a name.
  yield* UI.control({ role: "none", label: "Star" })
  // @ts-expect-error What a picture shows has to be said.
  yield* UI.control({ role: "image" })
  // @ts-expect-error A bar says what it is about.
  yield* UI.ProgressBar.add("Health", { value: 1 })
  // @ts-expect-error Only a container has something inside.
  yield* UI.Label.add("Text", { text: "Hi" }, Effect.void)
  // @ts-expect-error A grid needs its columns, in both spellings.
  yield* UI.grid({ gap: 4 })
  // @ts-expect-error The same for one that is a part of a node.
  yield* UI.Grid.add("Bag", { gap: 4 }, Effect.void)
  // @ts-expect-error A place is said with a cell. There are no anchors beside it.
  yield* UI.Label.add("Text", { text: "Hi", anchor: "center" })
  // @ts-expect-error A stack has no gap.
  yield* UI.stack({ gap: 4 })
  const text = yield* Node.state("loud"), loud = yield* Node.state(0.5)
  // @ts-expect-error A slider sets a number.
  yield* UI.Slider.add("Volume", { label: "Volume", value: text })
  // @ts-expect-error A value that nothing can set belongs in a bar.
  yield* UI.Slider.add("Volume", { label: "Volume", value: loud.get })
  // A button of the game is held by one on the canvas, and an axis by whatever has a width.
  yield* UI.Button.add("Brake", { label: "Brake", hold: Drive.Brake })
  yield* UI.control({ role: "image", label: "Wheel", hold: Drive.Steer })
  yield* UI.control({ role: "image", label: "Lever", hold: Drive.Steer, along: "y" })
  // @ts-expect-error A button is only down or up.
  yield* UI.Button.add("Wheel", { label: "Wheel", hold: Drive.Steer })
  // @ts-expect-error The same for one of your own.
  yield* UI.control({ role: "button", label: "Wheel", hold: Drive.Steer })
  // @ts-expect-error A message happens once, so there is nothing to hold.
  yield* UI.Button.add("Honk", { label: "Honk", hold: Honk })
  // @ts-expect-error What can be used has a name.
  yield* UI.Button.add("Close", {})
  // @ts-expect-error The same for one of your own.
  yield* UI.control({ role: "button" })
  // @ts-expect-error A container cannot be used, so it is never pressed.
  yield* Effect.map(UI.column(), column => column.pressed)
  // @ts-expect-error What scrolls has a name.
  yield* UI.Scroll.add("List", {}, Effect.void)
  // @ts-expect-error A row takes one item of its list, and these are numbers.
  yield* Node.each("Rooms", Row, Effect.succeed([1, 2]), String)
  yield* Node.each("Rooms", Row, Effect.succeed([{ id: "a" }]), room => room.id)
  // @ts-expect-error What a player writes in has a name.
  yield* UI.TextField.add("Name", { value: text })
  // @ts-expect-error A field sets a text.
  yield* UI.TextField.add("Name", { label: "Name", value: loud })
  // @ts-expect-error A number is set with a slider.
  yield* UI.TextField.add("Name", { label: "Name", value: text, type: "number" })
  // @ts-expect-error An Effect in HTML has to find its service in `make`.
  yield* UI.Html.add("Shop", {}, h => h.button.on("click", Effect.flatMap(Shop, shop => shop.buy)))
  const shop = yield* Shop
  yield* UI.Html.add("Shop", {}, h => h.button.on("click", shop.buy).children("Buy"))
  const { submitted } = yield* UI.TextField.add("Name", { label: "Name", value: text })
  yield* Node.connect(submitted, () => text.set(""))
  yield* UI.Slider.add("Volume", { label: "Volume", value: loud })
  const { pressed } = yield* UI.Button.add("Close", { label: "Close" }, UI.Label.add("Icon", { text: "x" }))
  yield* Node.connect(pressed, player => loud.set(Number(player)))
  const three: number = yield* UI.Row.add("Three", {}, Effect.succeed(3))
  // @ts-expect-error A container gives what is inside it gives.
  const words: string = yield* UI.Row.add("Four", {}, Effect.succeed(4))
  return [three, words]
})

class Plain extends Node.Service<Plain>()("Plain", { make: () => UI.Label.add("Text", { text: "Hi" }) }) {}
const drawn = Effect.scoped(Browser.run(Browser.surface(Plain, { size: "fill" }), null as never as Element))
export const works = () => Effect.runFork(drawn.pipe(Effect.provide(Canvas.layer)))
// @ts-expect-error Nothing draws it: the program lacks a layer with `Renderer2D`.
export const undrawn = () => Effect.runFork(drawn)

const stall = Effect.scoped(Browser.run(Browser.surface(Stall, { size: "fill" }), null as never as Element)).pipe(Effect.provide(Canvas.layer))
// @ts-expect-error HTML that asks for a service needs a program that has it.
export const unserved = () => Effect.runFork(stall)
export const served = () => Effect.runFork(stall.pipe(Effect.provideService(Shop, { buy: Effect.void, name: "Shop" })))

class Boxed extends Node.Service<Boxed>()("Boxed", { make: () => UI.Column.add("All", {}, Plain.add("Plain")) }) {}
/** A control is for one machine, so a game cannot have one. */
const inGame = Node.simulation(Boxed)
// @ts-expect-error Only a page can do this.
export const refusedInGame = Session.run(inGame)
