/** The browser entry: the view tree, the devices, and the two services the game leaves to its platform. */
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import { KeyValueStore } from "effect/persistence"
import { Input } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { AppView, Desktop } from "./app.ts"
import { System, Ui } from "./controls.ts"
import { RaceGame } from "./race.ts"

export const platform = Layer.mergeAll(
  Layer.succeed(Desktop)({ screenshot: Effect.void, quit: Effect.void }),
  Layer.provide(Input.layerBindings({ key: "harbor-rush/bindings" }), KeyValueStore.layerMemory)
)

export const play = (element: Element) =>
  Effect.scoped(Effect.provide(
    Browser.run(AppView, element, { seats: 2, input: [Ui, System, RaceGame] }),
    platform
  ))
