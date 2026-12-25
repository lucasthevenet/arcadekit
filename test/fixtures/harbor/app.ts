import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import { Node } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { App } from "./contracts.ts"
import { System } from "./controls.ts"
import { RaceScreen } from "./race-screen.ts"
import { Title, TitleView } from "./title.ts"
import { RaceScreenView } from "./views.ts"

/** The one service the game leaves to the platform, besides the binding store. */
export class Desktop extends Context.Service<Desktop, {
  readonly screenshot: Effect.Effect<void>
  readonly quit: Effect.Effect<void>
}>()("harbor-rush/Desktop") {}

/** The title or a race, never both. */
export const AppScene = Node.implement(App, {
  make: Effect.fnUntraced(function*() {
    const title = yield* Node.group("Title", Title)
    const race = yield* Node.group("Race", RaceScreen)
    const clear = Effect.andThen(title.free(() => true), race.free(() => true))
    yield* title.spawn({ winner: null })
    yield* Node.connect(Node.pressed(System.Screenshot), () => Node.fork(Desktop.use(desktop => desktop.screenshot)))
    const quitting = yield* Node.signal()
    yield* Node.connect(quitting, () => Node.fork(Desktop.use(desktop => desktop.quit)))
    return {
      newRace: players => Effect.andThen(clear, Effect.asVoid(race.spawn({ players }))),
      toTitle: winner => Effect.andThen(clear, Effect.asVoid(title.spawn({ winner }))),
      quit: quitting.emit()
    }
  })
})

export const AppView = Browser.node(AppScene, h =>
  h.div.attrs({ class: "app" }).children(...h.nodes(TitleView, RaceScreenView)))
