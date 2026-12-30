/** Nodes with a turn in each Nth tick: what a tick enters, and what each of their turns finds. */
import { Context, Effect } from "effect"
import { describe, expect, it } from "vitest"
import { Input, Node, Node2D, Player } from "arcadekit"
import { Spatial2D } from "arcadekit/spatial"
import type { Game as AnyGame } from "../src/internal/kernel/game.js"
import { present } from "../src/internal/kernel/players.js"
import { program } from "../src/internal/kernel/program.js"
import type { Input as Frames } from "../src/internal/kernel/records.js"
import { does, everywhere, quiet, through, ticks } from "./everywhere.ts"

const Pad = Input.actions("Pad", { Go: Input.button(), Shout: Input.button(), More: Input.button() })

class Hero extends Node.Service<Hero>()("Hero", {
  make: Effect.gen(function*() {
    const place = yield* Node2D.place({ x: 0, y: 0 })
    yield* Spatial2D.member()
    yield* Node.connect(Input.pressed(Pad.Go), () => place.update(at => ({ ...at, x: at.x + 5000 })))
  })
}) {}
const tiers = [{ within: 50 }, { within: 500, every: 4 }] as const

/** How many nodes of each class a tick enters for their processes, tick by tick. */
function entered(game: AnyGame<any>, inputs: readonly Frames[]): readonly Readonly<Record<string, number>>[] {
  const running = program(game, { services: Context.empty() }), here = present([Player.Id.make("0")])
  let state = running.start(here, 1)
  return inputs.map(input => {
    const seen: Record<string, number> = {}
    state = running.tick(state, input, { timing: { now: () => 0, system: (name, phase) => { if (phase === "process") seen[name] = (seen[name] ?? 0) + 1 } } })
    return seen
  })
}

describe("a tick with nodes that have fewer turns", () => {
  class Foe extends Node.Service<Foe>()("Foe", {
    make: Effect.fnUntraced(function*({ x, loose }: { readonly x: number; readonly loose: boolean }) {
      yield* Node2D.place({ x, y: 0 })
      yield* Spatial2D.awakeNear(Hero, tiers)
      const age = yield* Node.state(0), beats = yield* Node.state(0), own = yield* Node.state(0)
      yield* Node.every(ticks(3), beats.update(n => n + 1))
      yield* Node.process(Effect.flatMap(Node.delta, dt => age.update(n => n + 60 * dt)))
      // Its own turns do not count for this one, so it goes on in each tick of what is around the node.
      if (loose) yield* Node.unscaled(Node.process(own.update(n => n + 1)))
      return { age: Effect.map(age.get, Math.round), beats: beats.get, own: own.get }
    })
  }) {}
  const far = 40
  class Field extends Node.Service<Field>()("Field", {
    make: Effect.gen(function*() {
      const pace = yield* Node.state(1)
      yield* Node.timeScale(pace.get)
      yield* Node.connect(Player.anyone.pressed(Pad.Shout), () => pace.update(n => 1 - n))
      yield* Hero.add("Hero")
      const foes = yield* Node.group("Foes", Foe)
      yield* foes.spawn({ x: 10, loose: false })
      yield* foes.spawn({ x: 200, loose: true })
      yield* foes.spawn({ x: 9000, loose: false })
      for (let n = 0; n < far; n++) yield* foes.spawn({ x: 100 + n, loose: false })
      // One that joins later has its turns as the others do.
      yield* Node.connect(Player.anyone.pressed(Pad.More), () => foes.spawn({ x: 300, loose: false }))
      return { all: Effect.flatMap(foes.all, all => Effect.all(all.map(it => Effect.all(it)))) }
    })
  }) {}
  const Fields = Node.simulation(Field, { input: [Pad], players: 1 })
  const script = [...quiet(30), does(Pad.More), ...quiet(14), does(Pad.Shout), ...quiet(7), does(Pad.Shout), ...quiet(20), does(Pad.Go), ...quiet(12)]

  it("enters only those whose turn it is, and those that have something apart from their turns", () => {
    const seen = entered(Fields, script).map(({ Foe = 0 }) => Foe)
    // The near one and the one with a process of its own are entered in each tick, and a fourth of the others.
    for (let tick = 10; tick < 30; tick++) {
      expect(seen[tick]).toBeGreaterThan(2 + far / 8)
      expect(seen[tick]).toBeLessThan(2 + far / 2)
    }
    expect(seen.slice(10, 14).reduce((a, b) => a + b)).toBe(2 * 4 + far)
    // While the time around them stands still, nobody is. Then nobody is near, and only what has a time of its own goes on.
    expect(seen.slice(47, 52)).toEqual([0, 0, 0, 0, 0])
    expect(seen.at(-1)).toBe(1)
  })

  it("is at each of its turns where one is that has a turn in each tick, through a pause and with one that joins", () => {
    const seen = through(Fields, Field, script, root => root.all), behind = new Set<number>()
    for (const [tick, all] of seen.entries()) {
      if (tick < 5 || tick > 73) continue
      const [near, , never] = all
      for (const [nth, { age, beats }] of all.entries()) {
        if (nth === 2 || age === seen[tick - 1]![nth]?.age) continue
        // The one that joined is younger by as much as it was when it joined.
        if (nth === far + 3) behind.add(near!.age - age)
        else expect([age, beats], `tick ${tick}`).toEqual([near!.age, near!.beats])
      }
      for (const { age } of all.slice(3, far + 3)) expect(near!.age - age).toBeLessThan(4)
      expect(never!.age).toBeLessThanOrEqual(1)
    }
    expect(seen.at(-1)!.length).toBe(far + 4)
    expect(behind.size).toBe(1)
    // What is apart from its turns went on in each tick, and stood still with the time around it.
    expect(seen.at(-1)![1]!.own).toBe(script.length - 8)
    // Nobody is near at the end, so nothing goes on.
    expect(seen.at(-1)!.map(({ age }) => age)).toEqual(seen.at(-6)!.map(({ age }) => age))
    everywhere(Fields, script)
  })

  it("stands still right after a turn, whenever its hero left, so nothing of its time is still to come", () => {
    for (let phase = 0; phase < 4; phase++) {
      const left = 60 + phase, seen = through(Fields, Field, [...quiet(left), does(Pad.Go), ...quiet(20)], root => root.all)
      const stood = seen.at(-1)!.slice(3).map(({ age }) => age)
      // It goes on up to its next turn, which is in the tick itself for some and three later for others.
      for (const age of stood) expect(age).toBeGreaterThanOrEqual(left)
      expect(new Set(stood).size).toBeGreaterThan(1)
    }
  })
})
