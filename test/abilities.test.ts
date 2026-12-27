import { strict as assert } from "node:assert"
import { Effect, Schema } from "effect"
import { describe, expect, it } from "@effect/vitest"
import { Input, Message, Node, Player } from "arcadekit"
import { Ability } from "arcadekit/abilities"
import { Story } from "arcadekit/testing"
import { Timeline } from "arcadekit/timeline"
import { does, everywhere, quiet, through, ticks } from "./everywhere.ts"
import { Blocked, Keeper, Rain, SkybloomGame, Sunbeam } from "./fixtures/abilities/abilities.ts"
import { present } from "../packages/arcadekit/src/internal/kernel/players.js"
import { many, shared } from "./hosting.ts"

const { call, repeat, sequence, wait } = Timeline
const Pad = Input.actions("Pad", {
  Boost: Input.button(), Hop: Input.button(), Lift: Input.button(), Glide: Input.button(),
  Beacon: Input.button(), Shine: Input.button(), Cancel: Input.button(), Focus: Input.button(), Grant: Input.button(), Bang: Input.button()
})
class Land extends Message.player("Pad.Land", { pad: Schema.Int }) {}

class Wing extends Node.Service<Wing>()("Wing", { make: Effect.void }) {}

class Flyer extends Node.Service<Flyer>()("Flyer", {
  make: Effect.gen(function*() {
    const log = yield* Node.state<readonly string[]>([])
    const say = (what: string) => log.update(all => [...all, what])
    const kit = yield* Ability.make<{
      Boost: void; Hop: void; Lift: void; Glide: void; Land: { readonly pad: number }; Beacon: void; Shine: void; Bang: void
    }>()("Flight", {
      pools: { energy: { max: 8 }, focus: { max: 3, start: 0 } }, groups: { wing: ticks(4) }
    }, kit => ({
      Boost: { cooldown: ticks(30), charges: { max: 2 }, cast: call(say("boost")) },
      Hop: { cooldown: ticks(1), charges: { max: 3, every: ticks(5) }, cast: call(say("hop")) },
      Lift: { cost: { energy: 3, focus: 1 }, group: "wing", cooldown: ticks(2), cast: call(kit.pools.energy.add(100)) },
      Glide: { group: "wing", cast: sequence(wait(ticks(1)), call(say("glide")), wait(ticks(2))) },
      Land: {
        cost: { energy: 2 }, cooldown: ticks(9),
        cast: Effect.fn(function*({ pad }) {
          yield* Wing.add("Wing")
          return sequence(wait(ticks(2)), repeat(3, sequence(call(say(`land ${pad}`)), wait(ticks(2)))))
        })
      },
      Beacon: { interruptible: false, cast: sequence(wait(ticks(2)), call(say("beacon"))) },
      Shine: {
        cast: Effect.gen(function*() {
          yield* Node.process(Effect.flatMap(Input.read(Pad), ({ Shine }) =>
            Shine ? kit.pools.energy.add(-1) : kit.cancel))
          return wait("Infinity")
        })
      },
      Bang: { cast: call(Effect.andThen(say("bang"), Node.free)) }
    }))
    const refused = Effect.catch((reason: Ability.Refusal) => say(reason._tag === "Cooldown" ? `Cooldown ${Math.round(reason.left * 60)}` : reason._tag))
    for (const name of ["Boost", "Hop", "Lift", "Glide", "Beacon", "Shine", "Bang"] as const) {
      yield* Node.connect(Input.pressed(Pad[name]), () => refused(kit.cast(name)))
    }
    yield* Node.connect(Node.told(Land), ({ pad }) => refused(kit.cast("Land", { pad })))
    yield* Node.connect(Input.pressed(Pad.Cancel), () => Effect.flatMap(kit.cancel, done => done ? Effect.void : say("nothing")))
    yield* Node.connect(Input.pressed(Pad.Focus), () => kit.pools.focus.add(1))
    yield* Node.connect(Input.pressed(Pad.Grant), () => kit.grant("Boost", 9))
    yield* Node.connect(kit.ended, ({ ability, completed }) => completed ? Effect.void : say(`${ability} stopped`))
    const inTicks = (seconds: number | null | undefined) => typeof seconds === "number" ? Math.round(seconds * 60) : seconds
    return {
      log: log.get, energy: kit.pools.energy.get, focus: kit.pools.focus.get,
      casting: Effect.map(kit.casting, now => now && { ...now, at: inTicks(now.at), left: inTicks(now.left) }),
      hops: Effect.map(kit.charges("Hop"), now => ({ ...now, next: inTicks(now.next) })),
      boosts: kit.charges("Boost"), lands: kit.charges("Land"),
      refusal: (name: "Boost" | "Hop" | "Lift" | "Glide" | "Land") =>
        Effect.map(kit.refusal(name), no => no && "left" in no ? { ...no, left: inTicks(no.left) } : no),
      wings: Effect.map(Node.all(Wing), all => all.length)
    }
  })
}) {}

describe("an ability", () => {
  const Game = Node.simulation(Flyer, { input: [Pad], accepts: [Land], players: 1 })
  type Shape = (typeof Flyer)["Service"]
  const see = <A>(script: Parameters<typeof everywhere>[1], what: (flyer: Shape) => Effect.Effect<A, never, Node.Current>) => {
    everywhere(Game, script)
    return through(Game, Flyer, script, what)
  }

  it("cast on tick 1 is ready again when it has cooled down, and finite charges wait for a grant", () => {
    const seen = see([does(Pad.Boost), ...quiet(30), does(Pad.Boost), ...quiet(30), does(Pad.Boost), does(Pad.Grant)],
      it => Effect.all([it.log, it.refusal("Boost"), it.boosts]))
    expect(seen[0]).toEqual([["boost"], { _tag: "Cooldown", left: 30 }, { count: 1, max: 2, next: undefined }])
    expect(seen[29]![1]).toEqual({ _tag: "Cooldown", left: 1 })
    expect(seen[30]![1]).toBeUndefined()
    expect(seen[62]).toEqual([["boost", "boost", "NoCharges"], { _tag: "NoCharges", left: null }, { count: 0, max: 2, next: undefined }])
    expect(seen[63]).toEqual([["boost", "boost", "NoCharges"], undefined, { count: 2, max: 2, next: undefined }])
    expect(see(quiet(1), it => it.lands)).toEqual([{ count: Infinity, max: Infinity, next: undefined }])
  })

  it("pays from every pool at once, or from none, and shares a cooldown with its group", () => {
    const seen = see([does(Pad.Lift), does(Pad.Focus), does(Pad.Lift), does(Pad.Glide), ...quiet(3), does(Pad.Glide)],
      it => Effect.all([it.energy, it.focus, it.refusal("Lift"), it.refusal("Glide")]))
    expect(seen[0]).toEqual([8, 0, { _tag: "TooExpensive", pool: "focus", needs: 1, has: 0 }, undefined])
    // The energy it gives back stops at what the pool can hold.
    expect(seen[2]).toEqual([8, 0, { _tag: "Cooldown", left: 4 }, { _tag: "Cooldown", left: 4 }])
    expect(seen[6]![3]).toBeUndefined()
    expect(see([does(Pad.Focus), does(Pad.Lift), does(Pad.Glide), ...quiet(3), does(Pad.Glide), ...quiet(3)], it => it.log).at(-1))
      .toEqual(["Cooldown 3", "glide"])
  })

  it("gets its charges back one by one, on the time it was going to", () => {
    const seen = see([does(Pad.Hop), does(Pad.Hop), does(Pad.Hop), does(Pad.Hop), ...quiet(12)], it => it.hops)
    expect(seen.map(it => it.count)).toEqual([2, 1, 0, 0, 0, 1, 1, 1, 1, 1, 2, 2, 2, 2, 2, 3])
    expect(seen.map(it => it.next)).toEqual([5, 4, 3, 2, 1, 5, 4, 3, 2, 1, 5, 4, 3, 2, 1, undefined])
  })

  it("plays its cast, with what it declares there only for as long", () => {
    const script = [does(new Land({ pad: 7 })), does(Pad.Boost), ...quiet(7), does(Pad.Boost)]
    const seen = see(script, it => Effect.all([it.log, it.casting, it.wings]))
    expect(seen.map(([log]) => log.filter(it => it === "land 7").length)).toEqual([0, 0, 1, 1, 2, 2, 3, 3, 3, 3])
    expect(seen[1]!.slice(1)).toEqual([{ ability: "Land", data: { pad: 7 }, at: 1, left: 7 }, 1])
    expect(seen.map(it => it[2])).toEqual([1, 1, 1, 1, 1, 1, 1, 1, 0, 0])
    expect(seen.at(-1)![0]).toEqual(["Busy", "land 7", "land 7", "land 7", "boost"])
    expect(see(script, it => it.refusal("Boost"))[1]).toEqual({ _tag: "Busy", ability: "Land", left: 7 })
  })

  it("stops when it is cancelled and gives nothing back, unless it cannot be interrupted", () => {
    const seen = see([does(new Land({ pad: 1 })), ...quiet(2), does(Pad.Cancel), ...quiet(3), does(Pad.Cancel)],
      it => Effect.all([it.log, it.energy, it.refusal("Land"), it.wings]))
    expect(seen[3]).toEqual([["land 1", "Land stopped"], 6, { _tag: "Cooldown", left: 6 }, 0])
    expect(seen.at(-1)![0]).toEqual(["land 1", "Land stopped", "nothing"])
    expect(see([does(Pad.Beacon), does(Pad.Cancel), ...quiet(2)], it => it.log).at(-1)).toEqual(["nothing", "beacon"])
  })

  it("can last until its button is let go", () => {
    const seen = see([does(Pad.Shine), ...quiet(3)], it => Effect.all([it.log, it.casting, it.energy]))
    expect(seen[0]![1]).toMatchObject({ ability: "Shine", left: Infinity })
    expect(seen.at(-1)).toEqual([["Shine stopped"], undefined, 8])
  })

  it("may end the node it belongs to", () => {
    class Sky extends Node.Service<Sky>()("Sky", {
      make: Effect.gen(function*() {
        const flyers = yield* Node.group("Flyers", Flyer)
        yield* flyers.spawn()
        return { left: Effect.map(flyers.all, all => all.length) }
      })
    }) {}
    const SkyGame = Node.simulation(Sky, { input: [Pad], players: 1 })
    const script = [...quiet(1), does(Pad.Bang), ...quiet(2)]
    expect(through(SkyGame, Sky, script, sky => sky.left)).toEqual([1, 0, 0, 0])
    everywhere(SkyGame, script)
  })

  it("is refused when its rules make no sense", () => {
    const wrong = (what: RegExp, options: Ability.Options<string, string>, rule: Partial<Ability.Rules<void>>, name = "Dash") => {
      class Bad extends Node.Service<Bad>()("Bad", {
        make: Effect.asVoid(Ability.make<Record<string, void>>()("Kit", options, () => ({ [name]: { cast: wait("1 second"), ...rule } })))
      }) {}
      expect(() => through(Node.simulation(Bad), Bad, [], () => Effect.void)).toThrow(what)
    }
    wrong(/costs rage, which is not a pool/, {}, { cost: { rage: 1 } })
    wrong(/costs toString, which is not a pool/, { pools: {} }, { cost: { toString: 1 } as never })
    wrong(/costs 3 rage of 2/, { pools: { rage: { max: 2 } } }, { cost: { rage: 3 } })
    wrong(/costs -1 rage/, { pools: { rage: { max: 2 } } }, { cost: { rage: -1 } })
    wrong(/starts with 3 of 2/, { pools: { rage: { max: 2, start: 3 } } }, {})
    wrong(/which is not a group/, {}, { group: "wing" })
    wrong(/has 0 charges/, {}, { charges: { max: 0 } })
    wrong(/cannot name an ability/, {}, {}, "a/b")
    wrong(/needs an end/, {}, { cooldown: "Infinity" })
    wrong(/needs an end/, { groups: { wing: "Infinity" } }, { group: "wing" })
  })
})

const keeper = Player.Id.make("keeper")
const wind = Player.Id.make("wind")
it.effect("restarting a partly completed channel awards light only for new growth", () => Effect.gen(function*() {
  const rain = new Rain({ target: 1 })
  const beam = new Sunbeam({ target: 1 })
  const story = yield* Story.simulate(SkybloomGame, { roster: [keeper] })
  let seen = 0
  const step = (...input: readonly (Input.Pressable | Rain | Sunbeam)[]) => {
    for (const one of input) story.raise(keeper, one)
    story.tick()
    // Light tracks growth until Bloom spends it, and nobody casts Bloom here.
    const { light, trees } = garden()
    assert.equal(light, trees.reduce((total, tree) => total + tree.growth, 0))
    const fresh = story.emitted.slice(seen)
    seen = story.emitted.length
    return fresh.map(({ tag, message }) => message instanceof Blocked ? message.reason._tag : tag)
  }
  const garden = () => story.read(sky => sky.garden)
  assert.deepEqual(step(beam, rain, rain), ["InvalidTarget", "Watered", "Cooldown"])
  while (story.state.tick < 36) step()
  step(beam)
  while (story.state.tick < 72) step()
  assert.equal(garden().trees[1]!.growth, 1)
  assert.deepEqual(step(Keeper.Cancel, beam), ["Interrupted"])
  // At tick 130 the second pulse finishes the tree. The third pulse at 157 has no work left.
  while (story.state.tick < 130) step()
  assert.equal(garden().light, 3)
  assert.equal(garden().casting?.ability, "Sunbeam")
  while (story.state.tick < 165) step()
  assert.equal(garden().trees[1]!.grewAt, 130)
  assert.equal(garden().light, 3)
  assert.deepEqual(step(beam), ["InvalidTarget"])
}))

it.effect("a late cancellation rolls back predicted growth and light, and every peer lands on the same commit", () => Effect.gen(function*() {
  const empty: Input.Frame = { actions: {}, groups: [] }
  const roster = [keeper, wind]
  const length = 70
  const stopped = 64
  const open = () =>
    shared(many(SkybloomGame, { room: "garden", seats: 2 }))

  /** One member's frame of one press, as it looks once it has crossed a network. */
  const framed = (player: Player.Id, input: Input.Act) => Effect.gen(function*() {
    const source = yield* open()
    return JSON.parse(JSON.stringify(source.outgoing(player, Input.raise(empty, input)))) as Input.Frame
  })
  const rain = yield* framed(keeper, new Rain({ target: 0 }))
  const beam = yield* framed(keeper, new Sunbeam({ target: 0 }))
  const cancel = yield* framed(wind, Keeper.Cancel)

  const mine = (tick: number) => tick === 1 ? rain : tick === 37 ? beam : empty
  /** Every tick up to `through`, with both members' frames in on time. */
  const play = (game: Effect.Success<ReturnType<typeof open>>, through: number) => Effect.gen(function*() {
    for (let tick = 1; tick <= through; tick++) {
      game.line.enroll(tick, present(roster))
      game.line.submit(tick, keeper, mine(tick))
      game.line.submit(tick, wind, tick === stopped ? cancel : empty)
      game.line.advance()
      yield* game.confirm(tick)
    }
  })
  const clean = yield* open()
  yield* play(clean, length)

  // The same match, with the cancellation and the ticks after it predicted before the wind's frame lands.
  const slow = yield* open()
  yield* play(slow, stopped - 1)
  for (let tick = stopped; tick <= length; tick++) {
    slow.line.enroll(tick, present(roster))
    slow.line.submit(tick, keeper, mine(tick))
    slow.line.advance()
  }

  // Without the cancellation the beam ran to its second pulse, so the tree grew and paid a light.
  const predicted = slow.read(sky => sky.garden)
  assert.equal(predicted.light, 1)
  assert.equal(predicted.trees[0]!.growth, 1)
  for (let tick = stopped; tick <= length; tick++) {
    slow.line.submit(tick, wind, tick === stopped ? cancel : empty)
  }
  yield* slow.confirm(length)
  const corrected = slow.read(sky => sky.garden)
  assert.equal(corrected.light, 0)
  assert.equal(corrected.trees[0]!.growth, 0)
  assert.ok(slow.progress().rollbacks > 0)
  assert.equal(slow.checkpoint(), clean.checkpoint())
  assert.deepEqual(slow.heard, clean.heard)
}))
