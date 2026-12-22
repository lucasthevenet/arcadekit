/** The browser entry: the view tree, the devices, and the two services the game leaves to its platform. */
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import { KeyValueStore } from "effect/persistence"
import { Actions } from "arcadekit"
import { Screen } from "arcadekit/browser"
import { AppView, Desktop } from "./app.ts"
import { Sail, System, Ui } from "./controls.ts"

export const platform = Layer.mergeAll(
  Layer.succeed(Desktop)({ screenshot: Effect.void, quit: Effect.void }),
  Layer.provide(Actions.layerBindings({ key: "harbor-rush/bindings" }), KeyValueStore.layerMemory)
)

export const play = (element: Element) =>
  Effect.scoped(Effect.provide(
    Screen.run(AppView, element, { seats: 2, seed: 7, actions: [Ui, System, Sail] }),
    platform
  ))
