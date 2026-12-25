/** Timers in the state of a rule: when they end, who may set them, and what a checkpoint, a rollback and sleep do to them. */
import { strict as assert } from "node:assert"
import { Effect, Schema } from "effect"
import { it } from "@effect/vitest"
import { Behavior, Component, Entity, Field, Input, Message, Player, Scene, Session, System } from "arcadekit"
import { Story } from "arcadekit/testing"

const you = Player.Id.make("0")
const Name = Component.value("Name", Schema.String)
class Rang extends Message.make("Rang", { who: Schema.String, tick: Schema.Int }) {}
const Pad = Input.actions("Bells", { Ring: Input.button(), Numb: Input.button() })

const Bell = Behavior.make("Bell", {
  state: { left: Field.timer(0) }, read: [Name], emits: [Rang],
  on: { left: ({ name, tick, emit }) => emit(new Rang({ who: name, tick })) }
})

// Every way to set a timer. Each of them sets its bell to 3 in tick 5.
const now = 5, ticks = 3
const quiet = <const N extends string>(name: N) => Entity.make(name, { has: [Name(name), Bell] })
const stepping = <const N extends string>(name: N, phase: "decide" | "act" | "physics" | "resolve") => Entity.make(name, {
  has: [Name(name), Bell], phase, step: ({ bell, tick }) => { if (tick === now) bell.left = ticks }
})
const Decides = stepping("Decides", "decide"), Acts = stepping("Acts", "act")
const Solves = stepping("Solves", "physics"), Resolves = stepping("Resolves", "resolve")
class Pull extends Message.make("Pull") {}
const Told = Entity.make("Told", { has: [Name("Told"), Bell], accepts: [Pull], on: { Pull: ({ bell }) => { bell.left = ticks } } })
const Pressed = Entity.make("Pressed", { has: [Name("Pressed"), Bell], input: { Ring: Pad.Ring }, on: { Ring: ({ bell }) => { bell.left = ticks } } })
const Chained = Entity.make("Chained", {
  has: [Name("Chained"), Bell], state: { first: Field.timer(now) }, on: { first: ({ bell }) => { bell.left = ticks } }
})
const Begun = Entity.make("Begun", { has: [Name("Begun"), Bell], init: ({ bell }) => { bell.left = ticks } })
const Swept = quiet("Swept"), Handled = quiet("Handled"), Stepped = quiet("Stepped")
const Spawned = quiet("Spawned"), Hatched = quiet("Hatched"), First = quiet("First")
/** It would end in the very tick in which the scene sets it again. */
const Again = Entity.make("Again", { has: [Name("Again"), Bell({ left: now })] })
const Preset = Entity.make("Preset", { has: [Name("Preset"), Bell({ left: now + ticks })] })
const Attached = Entity.make("Attached", { has: [Name("Attached")], can: [Bell] })
const Gifted = Entity.make("Gifted", { has: [Name("Gifted")], can: [Bell] })

const Helper = System.make("Helper", {
  phase: "act", queries: { swept: { write: [Bell], with: [Swept] }, gifted: Gifted }, spawns: [Hatched], sends: [Pull],
  step: ({ queries, tick, send, spawn, attach }) => {
    if (tick !== now) return
    queries.swept.forEach(({ bell }) => { bell.left = ticks })
    queries.gifted.forEach(({ entity }) => attach(entity, Bell, { left: ticks }))
    spawn(Hatched, { bell: { left: ticks } })
    send(Told, new Pull())
  }
})
const Tower = Scene.simulation({
  name: "Tower", input: { Ring: Pad.Ring }, emits: [Rang], systems: [Helper],
  entities: [
    Decides, Acts, Solves, Resolves, Told, Pressed, Chained, Begun, Swept, Handled, Stepped, Spawned, Hatched, First, Again,
    Preset, Attached, Gifted
  ]
})
const TowerLogic = Tower.logic({
  init: ({ world }) => {
    for (const kind of [Decides, Acts, Solves, Resolves, Told, Chained, Swept, Handled, Stepped, Again, Preset, Attached, Gifted] as const) {
      world.spawn(kind as typeof Handled)
    }
    world.spawn(Pressed, { owner: you })
    world.spawn(First, { bell: { left: now + ticks } })
  },
  on: {
    Ring: $ => $.write(world => {
      for (const kind of [Handled, Again] as const) world.set(world.rows(kind)[0]!.entity, Bell, { left: ticks })
      world.attach(world.rows(Attached)[0]!.entity, Bell, { left: ticks })
      world.spawn(Spawned, { bell: { left: ticks } })
      world.spawn(Begun)
    })
  },
  step: $ => $.tick === now ? $.write(world => { world.set(world.rows(Stepped)[0]!.entity, Bell, { left: ticks }) }) : $
})
const everybody = [
  "Acts", "Again", "Attached", "Begun", "Chained", "Decides", "First", "Gifted", "Handled", "Hatched", "Preset", "Pressed",
  "Resolves", "Solves", "Spawned", "Stepped", "Swept", "Told"
]

it.effect("a timer that is set to n in some tick ends n ticks later, whoever sets it", () => Effect.gen(function*() {
  const story = yield* Story.simulate(TowerLogic, { roster: [you] })
  const saves: string[] = []
  const run = (from: number) => {
    for (let tick = from; tick <= 12; tick++) {
      if (tick === now) story.raise(you, Pad.Ring)
      story.tick()
      saves[tick] = story.checkpoint()
    }
  }
  run(1)
  const rang = story.emitted.map(fact => fact.body as Rang)
  assert.deepEqual(rang.map(({ who }) => who).toSorted(), everybody)
  assert.deepEqual(new Set(rang.map(({ tick }) => tick)), new Set([now + ticks]))
  // A checkpoint of any tick goes on to the same end.
  const whole = [...saves]
  for (let tick = 1; tick < 12; tick++) {
    story.restore(whole[tick]!)
    run(tick + 1)
    assert.deepEqual(saves.slice(1), whole.slice(1))
  }
}))

const Numb = Behavior.make("Numb", {
  state: { left: Field.timer(4) }, suspends: [Bell], on: { left: ({ detach }) => detach() }
})
const Sleeper = Entity.make("Sleeper", { has: [Name("Sleeper"), Bell({ left: 10 })], can: [Numb] })
const Dormitory = Scene.simulation({ name: "Dormitory", entities: [Sleeper], input: { Numb: Pad.Numb }, emits: [Rang] })
const DormitoryLogic = Dormitory.logic({
  init: ({ world }) => { world.spawn(Sleeper) },
  on: { Numb: $ => $.write(world => { world.attach(world.rows(Sleeper)[0]!.entity, Numb) }) }
})

it.effect("a timer stands still while its rule sleeps, and goes on afterwards", () => Effect.gen(function*() {
  const story = yield* Story.simulate(DormitoryLogic, { roster: [you] })
  const sleeper = () => story.world(Dormitory)!.rows(Sleeper)[0]!
  const rang = () => story.emitted.map(fact => (fact.body as Rang).tick)
  story.tick(2)
  story.press(you, Pad.Numb)
  // Pressed in tick 3 and released in tick 4.
  assert.deepEqual([sleeper().bell, sleeper().numb], [{ left: 7 }, { left: 3 }])
  const asleep = story.checkpoint()
  const wake = () => {
    story.tick(3)
    assert.deepEqual([sleeper().bell, sleeper().numb], [{ left: 7 }, undefined])
    story.tick(6)
    assert.deepEqual(rang(), [])
    story.tick()
    assert.deepEqual(rang(), [14])
  }
  wake()
  const end = story.checkpoint()
  const copy = yield* Story.simulate(DormitoryLogic, { roster: [you] })
  copy.restore(asleep)
  copy.tick(10)
  assert.equal(copy.checkpoint(), end)
  assert.deepEqual(copy.emitted.map(fact => (fact.body as Rang).tick), [14])
}))

it.effect("a rule that falls asleep in the tick its timer ends is told once it wakes", () => Effect.gen(function*() {
  const story = yield* Story.simulate(DormitoryLogic, { roster: [you] })
  story.tick(9)
  story.raise(you, Pad.Numb)
  story.tick(5)
  assert.equal(story.emitted.length, 0)
  story.tick()
  assert.deepEqual(story.emitted.map(fact => (fact.body as Rang).tick), [15])
}))

/** Two players watch one scene. The press of the other arrives after this client has run on without it. */
const watched = { role: "client", authority: "0" } as const
const late = <E, R>(open: Effect.Effect<Session.Running, E, R>, press: Input.Pressable, at: number, length: number) =>
  Effect.gen(function*() {
    const frames = (tick: number) => ({ "0": tick === at ? Input.raise(Input.neutral, press) : Input.neutral, "1": Input.neutral })
    const clean = yield* open, client = yield* open
    const expected: string[] = []
    for (let tick = 1; tick <= length; tick++) {
      clean.line.enroll(tick, ["0", "1"])
      for (const player of ["0", "1"] as const) clean.line.submit(tick, player, frames(tick)[player])
      clean.line.advance()
      yield* clean.confirm(tick)
      expected[tick] = clean.checkpoint()
    }
    // It predicts every tick before it hears of a single one.
    for (let tick = 1; tick <= length; tick++) {
      client.line.submit(tick, "1", frames(tick)["1"])
      client.line.advance()
    }
    for (let tick = 1; tick <= length; tick++) {
      client.line.enroll(tick, ["0", "1"])
      for (const player of ["0", "1"] as const) client.line.submit(tick, player, frames(tick)[player])
      yield* client.confirm(tick)
      assert.equal(client.checkpoint(), expected[tick], `tick ${tick}`)
    }
    assert.ok(client.progress().rollbacks > 0)
    assert.deepEqual(client.heard, clean.heard)
    return client.heard
  })

it.effect("a rollback starts, stops and suspends the same timers", () => Effect.gen(function*() {
  const tower = yield* late(Session.run(Session.online(TowerLogic, { room: "bells", seats: 2 }), watched), Pad.Ring, now, 8)
  assert.equal(tower.length, everybody.length)
  const dormitory = yield* late(Session.run(Session.online(DormitoryLogic, { room: "bells", seats: 2 }), watched), Pad.Numb, 3, 8)
  assert.deepEqual(dormitory, [])
}))

it.effect("a timer can be stopped, started again and left without a handler", () => Effect.gen(function*() {
  const heard: number[] = []
  const Clock = Entity.make("Clock", {
    state: { stopped: Field.timer(4), again: Field.timer(4), cooldown: Field.timer(2), idle: Field.timer(0) },
    on: { stopped: () => { heard.push(-1) }, again: ({ tick }) => { heard.push(tick) }, idle: () => { heard.push(-2) } },
    step: ({ state, tick }) => {
      if (tick === 3) state.stopped = 0
      if (tick === 3) state.again = 4
    }
  })
  const clock = yield* Story.entity(Clock)
  clock.tick(3)
  assert.deepEqual(clock.now()!.clock, { stopped: 0, again: 4, cooldown: 0, idle: 0 })
  clock.tick(17)
  assert.deepEqual(heard, [7])
}))

it.effect("two timers of one rule that end together are told in the order of its state", () => Effect.gen(function*() {
  const heard: string[] = []
  const Pair = Entity.make("Pair", {
    state: { a: Field.timer(2), b: Field.timer(2), c: Field.timer(2) },
    on: {
      // It takes the last one back before that is told.
      a: ({ state }) => { heard.push("a"); state.c = 0 }, b: () => { heard.push("b") }, c: () => { heard.push("c") }
    }
  })
  const pair = yield* Story.entity(Pair)
  pair.tick(3)
  assert.deepEqual(heard, ["a", "b"])
}))

it("a timer counts whole ticks, in the state of a rule and nowhere else", () => {
  assert.throws(() => Field.timer(1.5), /counts whole ticks, not 1\.5/)
  assert.throws(() => Field.timer(-1), /counts whole ticks, not -1/)
  assert.throws(() => Component.make("Fuse", { left: Field.timer(3) } as never), /left is a timer/)
})

it.effect("a timer that is set to what is no number of ticks fails where it is set", () => Effect.gen(function*() {
  const Bad = Entity.make("Bad", { state: { left: Field.timer(0) }, step: ({ state }) => { state.left = 0.5 } })
  const story = yield* Story.entity(Bad)
  assert.throws(() => story.tick(), /A timer counts whole ticks, not 0\.5/)
}))
