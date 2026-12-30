/**
 * What a time scale costs: 1000 units of 3 nodes, with a place, three timers and a process.
 *
 * A second match goes on from a checkpoint of each case, and must come to the same end.
 *
 * Run with `node bench/time-scale.ts`.
 */
import { strict as assert } from "node:assert"
import { Effect } from "effect"
import { Node, Node2D } from "arcadekit"
import { Spatial2D } from "arcadekit/spatial"
import { Story } from "arcadekit/testing"

class Part extends Node.Service<Part>()("Part", {
  make: Effect.gen(function*() {
    const beats = yield* Node.state(0)
    yield* Node.every("200 millis", beats.update(n => n + 1))
  })
}) {}
class Unit extends Node.Service<Unit>()("Unit", {
  make: Effect.fnUntraced(function*({ scale, hero }: { readonly scale: number | null; readonly hero: number | null }) {
    if (scale !== null) yield* Node.timeScale(scale)
    if (hero !== null) yield* Node.active(Spatial2D.within(Hero, 100))
    const place = yield* Node2D.place({ x: 0, y: 0 }), beats = yield* Node.state(0)
    yield* Node.process(Effect.flatMap(Node.delta, dt => place.update(pose => ({ ...pose, x: pose.x + dt }))))
    yield* Node.every("500 millis", beats.update(n => n + 1))
    yield* Part.add("Left")
    yield* Part.add("Right")
  })
}) {}
class Hero extends Node.Service<Hero>()("Hero", {
  make: ({ x }: { readonly x: number }) => Effect.andThen(Node2D.place({ x, y: 0 }), Spatial2D.member())
}) {}
/** `hero` is how far a hero is from the units, which rest beyond 100. */
interface How { readonly world?: number; readonly unit?: number; readonly hero?: number }
class Field extends Node.Service<Field>()("Field", {
  make: Effect.fnUntraced(function*({ world, unit, hero }: How) {
    if (world !== undefined) yield* Node.timeScale(world)
    if (hero !== undefined) yield* Hero.add("Hero", { x: hero })
    const units = yield* Node.group("Units", Unit)
    for (let i = 0; i < 1000; i++) yield* units.spawn({ scale: unit ?? null, hero: hero ?? null })
  })
}) {}
const cases: Record<string, How> = {
  "no scale": {}, "world at 1": { world: 1 }, "world at 0.3": { world: 0.3 }, "world at 0": { world: 0 },
  "each unit at 0.3": { unit: 0.3 }, "each near a hero": { hero: 0 }, "each far from it": { hero: 1000 }
}
const stories = await Effect.runPromise(Effect.all(Object.entries(cases).map(([name, props]) =>
  Effect.map(Effect.all([1, 2].map(() => Story.simulate(Node.simulation(Field), { props }))), ([live, again]) => ({ name, live: live!, again: again!, times: [] as number[] })))).pipe(Effect.scoped))
// They take turns, so that a slower moment of the computer reaches them all.
for (let round = 0; round < 360; round++) for (const { live, times } of stories) {
  const before = performance.now()
  live.tick()
  if (round >= 60) times.push(performance.now() - before)
}
console.table(stories.map(({ name, live, again, times }) => {
  const kept = live.checkpoint()
  again.restore(kept)
  live.tick(30)
  again.tick(30)
  assert.equal(again.checkpoint(), live.checkpoint())
  times.sort((a, b) => a - b)
  return { name, "p50 ms": +times[150]!.toFixed(3), "p95 ms": +times[285]!.toFixed(3), "checkpoint bytes": kept.length }
}))
