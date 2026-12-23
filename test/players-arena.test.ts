/**
 * Wind Relay on the scene kernel: one runner per member, each moved by its own member's controls, and laps banked in
 * the arena so that they outlive the runner that finished them.
 */
import { Effect } from "effect"
import { describe, expect, it } from "@effect/vitest"
import { Player } from "arcadekit"
import { Story } from "arcadekit/testing"
import { Arena, ArenaLogic, Pad, Runner, Sprint } from "../examples/players/arena.ts"

const ids = (count: number) => Array.from({ length: count }, (_, slot) => Player.Id.make(String(slot)))
const relay = (length: number, members = 2) =>
  Story.simulate(ArenaLogic, { props: { length }, roster: ids(members) })
const laps = (story: Story.Story) => story.events.filter(fact => fact.tag === "Lap")

describe("the relay arena", () => {
  it.effect("gives every member its own runner and sprints only the one that asked", () => Effect.gen(function*() {
    const story = yield* relay(30)
    story.tick()
    expect(story.model(Runner, Player.Id.make("0"))).toEqual({ distance: 0, cooldown: 0 })
    story.submit(Player.Id.make("1"), Runner, new Sprint(), Player.Id.make("1"))
    story.tick()
    expect(story.model(Runner, Player.Id.make("1"))).toEqual({ distance: 5, cooldown: 11 })
    expect(story.model(Runner, Player.Id.make("0"))).toEqual({ distance: 0, cooldown: 0 })
    // The cooldown holds the next sprint off, and runs down by one a tick.
    story.submit(Player.Id.make("1"), Runner, new Sprint(), Player.Id.make("1"))
    story.tick()
    expect(story.model(Runner, Player.Id.make("1"))).toEqual({ distance: 5, cooldown: 10 })
  }))

  it.effect("moves each runner with its own member's controls", () => Effect.gen(function*() {
    const story = yield* relay(300)
    story.hold(Player.Id.make("0"), Pad.move, 1)
    story.tick(3)
    expect(story.model(Runner, Player.Id.make("0"))!.distance).toBeGreaterThan(0)
    expect(story.model(Runner, Player.Id.make("1"))!.distance).toBe(0)
  }))

  it.effect("banks a lap in the arena and resets the runner that finished it", () => Effect.gen(function*() {
    const story = yield* relay(5)
    story.tick()
    story.submit(Player.Id.make("1"), Runner, new Sprint(), Player.Id.make("1"))
    story.tick()
    expect(laps(story).map(fact => fact.key)).toEqual(["1"])
    expect(story.model(Arena)).toEqual({ laps: 1 })
    expect(story.model(Runner, Player.Id.make("1"))).toEqual({ distance: 0, cooldown: 11 })
    expect(story.model(Runner, Player.Id.make("0"))).toEqual({ distance: 0, cooldown: 0 })
  }))

  it.effect("keeps the laps a member banked after the room has let that member go", () => Effect.gen(function*() {
    const story = yield* relay(5)
    story.submit(Player.Id.make("1"), Runner, new Sprint(), Player.Id.make("1"))
    story.tick(2)
    expect(story.model(Arena)).toEqual({ laps: 1 })
    story.roster(ids(1))
    story.tick(2)
    expect(story.model(Runner, Player.Id.make("1"))).toBeUndefined()
    expect(story.model(Arena)).toEqual({ laps: 1 })
  }))

  it.effect("carries each runner through a checkpoint and starts the next holder of a member at the line", () => Effect.gen(function*() {
    const story = yield* relay(30)
    story.submit(Player.Id.make("1"), Runner, new Sprint(), Player.Id.make("1"))
    story.tick(2)
    const saved = story.checkpoint()
    story.restore(saved)
    expect(story.checkpoint()).toBe(saved)
    expect(story.model(Runner, Player.Id.make("1"))).toEqual({ distance: 5, cooldown: 10 })
    // The member goes out of the roster for a tick, which is what the room does when it hands a seat to somebody else.
    story.roster(ids(1))
    story.tick(2)
    story.roster(ids(2))
    story.tick(2)
    expect(story.model(Runner, Player.Id.make("1"))).toEqual({ distance: 0, cooldown: 0 })
    expect(story.model(Runner, Player.Id.make("0"))).toEqual({ distance: 0, cooldown: 0 })
  }))
})
