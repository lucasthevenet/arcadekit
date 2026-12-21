import { Effect, Layer } from "effect"
import type { KeyValueStore } from "effect/persistence/KeyValueStore"
import { Browser, Controls, type Driver } from "../../api/index.ts"
import { HelmBindings } from "../boat/Helm.ts"
import { UiBindings } from "../menu/Ui.ts"
import { type Camera, GameScreen } from "./Game.ts"
import { SystemBindings } from "./System.ts"

declare const Platform: Layer.Layer<KeyValueStore | Driver.Rooms | Camera>

const Harbor = Layer.mergeAll(HelmBindings, UiBindings, SystemBindings, Controls.Bindings.layer).pipe(
  Layer.provideMerge(Platform)
)

export const main = (target: Element) =>
  Effect.runFork(Browser.run(GameScreen, { target, seats: 2 }).pipe(Effect.provide(Harbor)))
