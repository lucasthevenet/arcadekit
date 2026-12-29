import type { Layer } from "effect"
import type { Physics2D } from "arcadekit/physics/2d"
import { Jolt2D } from "@arcadekit/jolt/2d"
import { Rapier2D } from "@arcadekit/rapier/2d"

export type EngineLayer = Layer.Layer<Physics2D.Engine, Rapier2D.InitializationError | Jolt2D.InitializationError>
/** The 2D engines, for tests of what each of them has to do. */
export const engines: readonly { readonly name: string; readonly layer: EngineLayer; readonly version: string }[] = [
  { name: "Rapier", layer: Rapier2D.layer, version: "rapier2d/0.21.0/1" },
  { name: "Jolt", layer: Jolt2D.layer, version: "jolt2d/5.6.0/1" }
]
