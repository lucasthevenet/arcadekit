/**
 * Wind Relay: one runner per member, each moved by its own member's controls, and laps banked in
 * the arena so that they outlive the runner that finished them.
 */
import { Effect } from "effect"
import { describe, expect, it } from "@effect/vitest"
import { Player } from "arcadekit"
import { Story } from "arcadekit/testing"
import { ArenaGame, Lap, Pad } from "./fixtures/players/arena.ts"

const ids = (count: number) => Array.from({ length: count }, (_, slot) => Player.Id.make(String(slot)))
const relay = (length: number, members = 2) =>
  Story.simulate(ArenaGame, { props: { length }, roster: ids(members) })
type Relay = Effect.Success<ReturnType<typeof relay>>
/** How far this member's runner is, and how many ticks before it can sprint again. Nothing, when it has none. */
const runner = (story: Relay, member: string) => story.read(Effect.fnUntraced(function*({ runners }) {
  const found = (yield* runners).find(({ player }) => player === member)
  return found && { distance: yield* found.distance, cooldown: Math.round((yield* found.cooldown) * 60) }
}))
const banked = (story: Relay) => story.read(arena => arena.laps)

describe("the relay arena", () => {
  it.effect("gives every member its own runner and sprints only the one that asked", () => Effect.gen(function*() {
    const story = yield* relay(30)
    story.tick()
    expect(runner(story, "0")).toEqual({ distance: 0, cooldown: 0 })
    story.raise(Player.Id.make("1"), Pad.Sprint)
    story.tick()
    expect(runner(story, "1")).toEqual({ distance: 5, cooldown: 12 })
    expect(runner(story, "0")).toEqual({ distance: 0, cooldown: 0 })
    // It runs from the tick after the press. The cooldown holds the next sprint off, and runs down by one a tick.
    story.raise(Player.Id.make("1"), Pad.Sprint)
    story.tick()
    expect(runner(story, "1")).toEqual({ distance: 5, cooldown: 11 })
  }))

  it.effect("moves each runner with its own member's controls", () => Effect.gen(function*() {
    const story = yield* relay(300)
    story.hold(Player.Id.make("0"), Pad.Move, 1)
    story.tick(3)
    expect(runner(story, "0")!.distance).toBeGreaterThan(0)
    expect(runner(story, "1")!.distance).toBe(0)
  }))

  it.effect("banks a lap in the arena and resets the runner that finished it", () => Effect.gen(function*() {
    const story = yield* relay(5)
    story.tick()
    story.raise(Player.Id.make("1"), Pad.Sprint)
    story.tick()
    expect(story.emitted.map(fact => fact.message)).toEqual([new Lap({ by: Player.Id.make("1") })])
    expect(banked(story)).toBe(1)
    expect(runner(story, "1")).toEqual({ distance: 0, cooldown: 12 })
    expect(runner(story, "0")).toEqual({ distance: 0, cooldown: 0 })
  }))

  it.effect("keeps the laps a member banked after the room has let that member go", () => Effect.gen(function*() {
    const story = yield* relay(5)
    story.raise(Player.Id.make("1"), Pad.Sprint)
    story.tick(2)
    expect(banked(story)).toBe(1)
    story.roster(ids(1))
    story.tick(2)
    expect(runner(story, "1")).toBeUndefined()
    expect(banked(story)).toBe(1)
  }))

  it.effect("carries each runner through a checkpoint and starts the next holder of a member at the line", () => Effect.gen(function*() {
    const story = yield* relay(30)
    story.raise(Player.Id.make("1"), Pad.Sprint)
    story.tick(2)
    const saved = story.checkpoint()
    story.restore(saved)
    expect(story.checkpoint()).toBe(saved)
    expect(runner(story, "1")).toEqual({ distance: 5, cooldown: 11 })
    // The member goes out of the roster for a tick, which is what the room does when it hands a seat to somebody else.
    story.roster(ids(1))
    story.tick(2)
    story.roster(ids(2))
    story.tick(2)
    expect(runner(story, "1")).toEqual({ distance: 0, cooldown: 0 })
    expect(runner(story, "0")).toEqual({ distance: 0, cooldown: 0 })
  }))
})
