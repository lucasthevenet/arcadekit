import { Draw3D } from "@arcadekit/three"
import { Node, type Session } from "arcadekit"
import { Effect } from "effect"
import { Race } from "../race/craft.ts"
import { Pilot } from "../race/pilot.ts"
import type { RaceGame } from "../race/race.ts"
import { Rival } from "../race/rival.ts"
import { Art } from "./art.ts"
import { Chase } from "./chase.ts"
import { PilotView, RivalView } from "./crafts.ts"

// What moves with the race. It provides the race that it shows to the views
// below it, so they ask for it as the crafts of the game do.
class RaceView extends Node.Service<RaceView>()("RaceView", {
  make: (race: Node.Observed<typeof Race>) =>
    Effect.gen(function* () {
      yield* Node.follow(Rival, RivalView)
      yield* Node.follow(Pilot, PilotView)
      yield* Chase.add("Chase")
    }).pipe(Effect.provideService(Race, race))
}) {}

// Solstice Canyon, with everyone who races through it.
export class World extends Node.Service<World>()("World", {
  make: Effect.fnUntraced(function* ({ race }: { readonly race: Session.MatchOf<typeof RaceGame> }) {
    const { rocks, track, batches } = yield* Art
    yield* Draw3D.AmbientLight.add("Fill", { color: 0xd7e6ff, intensity: 1.6 })
    yield* Draw3D.DirectionalLight.add("Sun", { position: [-45, 60, 25], color: 0xffedd7, intensity: 2.4 })
    yield* Draw3D.Fog.add("Haze", { color: 0xf6c5a3, density: 0.0029 })
    yield* Draw3D.Mesh.add("Rocks", rocks)
    yield* Effect.forEach(track, (part, i) => Draw3D.Mesh.add(`Track ${i + 1}`, part))
    yield* Effect.forEach(batches, ({ geometry, material, matrices }, i) =>
      Draw3D.Instances.add(`Scenery ${i + 1}`, {
        geometry,
        material,
        count: matrices.length,
        write: (matrix, j) => matrix.copy(matrices[j]!)
      })
    )
    yield* Node.follow(Race, RaceView, { in: race })
  })
}) {}
