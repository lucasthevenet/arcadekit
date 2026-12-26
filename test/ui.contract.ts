/** What the types of controls refuse. A line under `@ts-expect-error` that starts to compile fails this. */
import { Effect } from "effect"
import { Node, Session } from "arcadekit"
import { Browser, Canvas } from "arcadekit/browser"
import { UI } from "arcadekit/ui"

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
  const three: number = yield* UI.Row.add("Three", {}, Effect.succeed(3))
  // @ts-expect-error A container gives what is inside it gives.
  const text: string = yield* UI.Row.add("Four", {}, Effect.succeed(4))
  return [three, text]
})

class Plain extends Node.Service<Plain>()("Plain", { make: () => UI.Label.add("Text", { text: "Hi" }) }) {}
const drawn = Effect.scoped(Browser.run(Browser.surface(Plain, { size: "fill" }), null as never as Element))
export const works = () => Effect.runFork(drawn.pipe(Effect.provide(Canvas.layer)))
// @ts-expect-error Nothing draws it: the program lacks a layer with `Renderer2D`.
export const undrawn = () => Effect.runFork(drawn)

class Boxed extends Node.Service<Boxed>()("Boxed", { make: () => UI.Column.add("All", {}, Plain.add("Plain")) }) {}
/** A control is for one machine, so a game cannot have one. */
const inGame = Node.simulation(Boxed)
// @ts-expect-error Only a page can do this.
export const refusedInGame = Session.local(inGame)
