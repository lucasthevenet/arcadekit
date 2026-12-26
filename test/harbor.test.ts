import { type Context, Effect } from "effect"
import { describe, expect, it } from "@effect/vitest"
import { Input, Player, Session } from "arcadekit"
import { Replay } from "arcadekit/replay"
import { Story } from "arcadekit/testing"
import { LapCompleted, Race, RaceGame, RaceOver, RaceScene, Sail, type Sailing, Ui, type Vec } from "./fixtures/harbor/index.ts"

const one = Player.Id.make("one")
const two = Player.Id.make("two")
const roster = [one, two]

/** How to steer at the next buoy. A race needs a pilot. */
const helm = (boat: Sailing, buoy: Vec) => {
  const off = Math.atan2(buoy.y - boat.y, buoy.x - boat.x) - boat.heading
  return Math.max(-1, Math.min(1, Math.atan2(Math.sin(off), Math.cos(off)) * 30))
}
const afloat = (race: Context.Service.Shape<typeof Race>) => Effect.flatMap(race.fleet, Effect.forEach(boat =>
  Effect.map(race.next(boat.rounded), buoy => ({ ...boat, steer: helm(boat, buoy) }))))

const open = Story.simulate(RaceGame, { props: { laps: 1 }, roster, seed: 7 })
type Open = Effect.Success<typeof open>

const sail = (story: Open, ticks: number) => {
  for (let i = 0; i < ticks; i++) {
    for (const { player, steer } of story.read(afloat)) {
      story.hold(player, Sail.Steer, steer)
      story.hold(player, Sail.Throttle, 1)
    }
    story.tick()
  }
}
const phase = (story: Open) => story.read(race => race.phase)
const boat = (story: Open, player: Player.Id) => story.read(afloat).find(boat => boat.player === player)!

describe("harbor rush, headless", () => {
  it.effect("runs a race from the countdown to the finish", () => Effect.gen(function*() {
    const story = yield* open
    expect(phase(story)).toBe("Start")

    // While the countdown exists it captures all of `Sail`, so the boats cannot move.
    sail(story, 60)
    expect(boat(story, one)).toMatchObject({ x: 10, speed: 0 })

    sail(story, 121)
    expect(phase(story)).toBe("Racing")
    expect(boat(story, one).speed).toBe(12)

    for (let i = 0; i < 4000 && phase(story) !== "Over"; i++) sail(story, 1)
    expect(phase(story)).toBe("Over")
    expect(story.read(race => race.finished).length).toBeGreaterThanOrEqual(1)
    expect(story.emitted.filter(({ tag }) => tag === RaceOver.tag)).toHaveLength(1)
  }))

  it.effect("decides a photo finish by the order of the boats", () => Effect.gen(function*() {
    const story = yield* open
    sail(story, 181)
    while (story.read(afloat).some(boat => boat.rounded < 2)) sail(story, 1)

    // Put both boats the same distance short of the last buoy, far enough apart not to draft.
    const last = story.read(race => race.next(2))
    interface Saved {
      readonly type: string
      readonly props: { readonly player?: string }
      readonly cells: unknown[]
      readonly children: readonly Saved[]
    }
    const saved = JSON.parse(story.checkpoint()) as { readonly tree: { readonly root: Saved } }
    const place = (node: Saved) => {
      if (node.type === "Boat") {
        const bearing = node.props.player === one ? Math.PI : Math.PI / 2
        const from = { x: last.x + Math.cos(bearing) * 4.4, y: last.y + Math.sin(bearing) * 4.4 }
        node.cells.splice(0, 3, { ...from, heading: bearing + Math.PI, speed: 0 }, 2, null)
      }
      node.children.forEach(place)
    }
    place(saved.tree.root)
    story.restore(JSON.stringify(saved))
    for (const player of roster) story.hold(player, Sail.Steer, 0)
    while (phase(story) !== "Over") story.tick()

    // One tick, two boats home: the roster decides, because the boat of `one` runs before the boat of `two`.
    expect(story.read(race => race.finished)).toEqual([one, two])
    expect(story.emitted.filter(({ tag }) => tag === RaceOver.tag).map(({ message }) => message))
      .toEqual([new RaceOver({ winner: one })])
    expect(story.emitted.filter(({ tag }) => tag === LapCompleted.tag).map(({ message }) => message))
      .toEqual([new LapCompleted({ player: one, lap: 1 }), new LapCompleted({ player: two, lap: 1 })])
  }))

  it.effect("keeps a boat's own steering inside its open inventory", () => Effect.gen(function*() {
    const story = yield* open
    sail(story, 181)
    for (const player of roster) story.hold(player, Sail.Steer, 0)
    story.press(one, Sail.Bag)

    // The bag captures `Ui` and `Sail.Steer` of its own player only.
    const before = story.read(afloat)
    story.hold(one, Sail.Steer, 1)
    story.hold(two, Sail.Steer, 1)
    story.tick()
    const after = story.read(afloat)
    expect(after[0]!.heading).toBe(before[0]!.heading)
    expect(after[1]!.heading).toBeGreaterThan(before[1]!.heading)
    story.press(one, Sail.Boost)
    expect(boat(story, one).boost).toBeCloseTo(0.75, 1)

    // Confirm uses the selected item, which the boat hears, and the bag closes behind it.
    story.press(one, Ui.Confirm)
    expect(boat(story, one).boost).toBeGreaterThan(2.5)
    story.tick()
    expect(boat(story, one).heading).toBeGreaterThan(before[0]!.heading)
  }))
})

describe("harbor rush, on a session", () => {
  /** A real race on a local session, recorded. */
  const sailed = (ticks: number) => Effect.gen(function*() {
    const game = yield* Session.run(Session.local(RaceGame, { seats: 2, seed: 7, props: { laps: 1 } }), {
      record: true, checkpointInterval: 25
    })
    for (let at = 0; at < ticks; at++) {
      yield* game.tick(Object.fromEntries(game.read(afloat).map(({ player, steer }) => [player, {
        actions: { [Sail.Steer.id]: steer, [Sail.Throttle.id]: 1 }, groups: [], messages: []
      } satisfies Input.Frame])))
    }
    return game
  })

  it.effect("replays a recorded race, and the same race from a serialized checkpoint", () => Effect.gen(function*() {
    const game = yield* sailed(400)
    expect(game.read(afloat)[0]!.rounded).toBeGreaterThan(0)

    const tape = yield* Replay.decode(Replay.encode(game.recording()!))
    const whole = yield* Replay.run(RaceGame, tape)
    expect(whole.checkpoint).toEqual(game.checkpoint())
    expect(whole.diverged).toEqual([])

    // Every anchor in the recording is a checkpoint that reaches the same end on its own.
    const anchors = tape.ticks.flatMap((entry, index) =>
      entry.checkpoint === undefined ? [] : [tape.start + index + 1])
    expect(anchors.length).toBeGreaterThan(4)
    for (const anchor of anchors) {
      const sought = yield* Replay.run(RaceGame, tape, { at: anchor, seek: true })
      expect(sought.tick).toBe(anchor)
      expect(sought.checkpoint).toEqual(tape.ticks[anchor - tape.start - 1]!.checkpoint)
    }
    const resumed = yield* Replay.run(RaceGame, tape, { at: tape.start + tape.ticks.length, seek: true })
    expect(resumed.hash).toBe(whole.hash)
  }))
})

it("names its root after the contract", () => expect(RaceScene.key).toBe("Race"))
