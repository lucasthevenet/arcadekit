import { Draw3D, Three } from "@arcadekit/three"
import { Node, type Session } from "arcadekit"
import { Effect } from "effect"
import { Race } from "../race/craft.ts"
import type { RaceGame } from "../race/race.ts"
import { Rival } from "../race/rival.ts"
import { Art } from "./art.ts"
import { Chase } from "./chase.ts"
import { PilotView, RivalView } from "./crafts.ts"
import { Lens } from "./optics.ts"
import { presentRace } from "./parade.ts"

// What moves with the race. It provides the race that it shows to the views
// below it, so they ask for it as the crafts of the game do.
class RaceView extends Node.Service<RaceView>()("RaceView", {
  make: (match: Node.Observed<typeof Race>) =>
    Effect.gen(function* () {
      const { flyover } = yield* Art
      const clock = Node.between((yield* Race).clock)
      yield* Three.paint(h => Effect.map(clock, ticks => flyover.draw(h, ticks / 60)))
      yield* Node.follow(Rival, RivalView)
      yield* PilotView.add("Pilot")
      yield* Chase.add("Chase")
    }).pipe(Effect.provideServiceEffect(Race, presentRace(match)))
}) {}

// Solstice Canyon, with everyone who races through it.
export class World extends Node.Service<World>()("World", {
  make: Effect.fn(function* ({ race }: { readonly race: Session.MatchOf<typeof RaceGame> }) {
    const { rocks, track, batches } = yield* Art
    const { hdr } = yield* Lens
    yield* Draw3D.AmbientLight.add("Fill", { color: 0xb0cdff, intensity: hdr ? 1.24 : 2.4 })
    yield* Draw3D.Fog.add("Haze", { color: 0xffc394, density: 0.0021 })
    yield* Draw3D.Mesh.add("Rocks", { ...rocks, castShadow: true })
    yield* Effect.forEach(track, (part, i) => Draw3D.Mesh.add(`Track ${i + 1}`, { ...part, receiveShadow: true }))
    yield* Effect.forEach(batches, ({ geometry, material, matrices }, i) =>
      Draw3D.Instances.add(`Scenery ${i + 1}`, {
        geometry,
        material,
        castShadow: true,
        receiveShadow: true,
        count: matrices.length,
        write: (matrix, j) => matrix.copy(matrices[j]!)
      })
    )
    yield* Node.follow(Race, RaceView, { in: race })
  })
}) {}
