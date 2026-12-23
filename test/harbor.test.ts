import { Effect } from "effect"
import { describe, expect, it } from "@effect/vitest"
import { Input, Player, Session } from "arcadekit"
import { Replay } from "arcadekit/replay"
import { Story } from "arcadekit/testing"
import { Boat, Countdown, Course, Inventory, Race, RaceLogic, Sail, Scoreboard, Ui } from "../examples/harbor/index.ts"

const one = Player.Id.make("one")
const two = Player.Id.make("two")
const roster = [one, two]

/** Steer each boat at its next buoy and hold the throttle open. A race needs a pilot. */
function pilot(story: Story.Story) {
  const course = story.model(Course)!
  for (const player of roster) {
    const boat = story.model(Boat, player)
    if (!boat) continue
    const buoy = course.buoys[boat.rounded % course.buoys.length]!
    const wanted = Math.atan2(buoy.y - boat.y, buoy.x - boat.x)
    const off = Math.atan2(Math.sin(wanted - boat.heading), Math.cos(wanted - boat.heading))
    story.hold(player, Sail.steer, Math.max(-1, Math.min(1, off * 30)))
    story.hold(player, Sail.throttle, 1)
  }
}

const sail = (story: Story.Story, ticks: number) => {
  for (let i = 0; i < ticks; i++) {
    pilot(story)
    story.tick()
  }
}

describe("harbor rush, headless", () => {
  it.effect("runs a race from the countdown to the finish", () => Effect.gen(function*() {
    const story = yield* Story.simulate(RaceLogic, { props: { laps: 1 }, roster, seed: 7 })
    expect(story.model(Race)).toEqual({ phase: "Start" })

    // While the countdown exists it captures every `sail.*`, so the boats cannot move.
    sail(story, 60)
    expect(story.input(Boat, one)).toEqual({ steer: 0, throttle: 0, boost: false, inventory: false })
    expect(story.model(Boat, one)?.x).toBe(10)

    sail(story, 121)
    expect(story.model(Race)).toEqual({ phase: "Racing" })
    expect(story.model(Countdown)).toBeUndefined()
    expect(story.input(Boat, one)?.throttle).toBe(1)

    for (let i = 0; i < 4000 && story.model(Race)?.phase !== "Over"; i++) {
      pilot(story)
      story.tick()
    }
    expect(story.model(Race)).toEqual({ phase: "Over" })
    expect(story.model(Course)?.finished.length).toBeGreaterThanOrEqual(1)
    expect(story.model(Scoreboard)?.laps[one]).toBe(1)
    expect(story.events.filter(event => event.tag === "RaceOver")).toHaveLength(1)
  }))

  it.effect("decides a photo finish by tree order", () => Effect.gen(function*() {
    const story = yield* Story.simulate(RaceLogic, { props: { laps: 1 }, roster, seed: 7 })
    sail(story, 181)
    while (roster.some(player => (story.model(Boat, player)?.rounded ?? 0) < 2)) {
      pilot(story)
      story.tick()
    }

    // Put both boats the same distance short of the last buoy, far enough apart not to draft.
    const last = story.model(Course)!.buoys[2]!
    const saved = JSON.parse(story.checkpoint()) as {
      nodes: { path: string; model: Record<string, number> }[]
    }
    const placed = { [`Boat:${one}`]: Math.PI, [`Boat:${two}`]: Math.PI / 2 }
    for (const node of saved.nodes) {
      const bearing = placed[node.path.slice(node.path.lastIndexOf("/") + 1)]
      if (bearing === undefined) continue
      node.model["x"] = last.x + Math.cos(bearing) * 4.4
      node.model["y"] = last.y + Math.sin(bearing) * 4.4
      node.model["heading"] = bearing + Math.PI
      node.model["boost"] = 0
    }
    story.restore(JSON.stringify(saved))
    for (const player of roster) story.hold(player, Sail.steer, 0)
    while (story.model(Race)?.phase !== "Over") story.tick()

    // One tick, two boats home: the roster decides, because Boat:one commits before Boat:two.
    expect(story.model(Course)?.finished).toEqual([one, two])
    const won = story.events.filter(event => event.tag === "Won")
    expect(won).toHaveLength(1)
    expect(won[0]?.body).toEqual({ _tag: "Won", player: one })
    expect(story.model(Scoreboard)?.laps).toEqual({ [one]: 1, [two]: 1 })
  }))

  it.effect("keeps a boat's own steering inside its open inventory", () => Effect.gen(function*() {
    const story = yield* Story.simulate(RaceLogic, { props: { laps: 1 }, roster, seed: 7 })
    sail(story, 181)

    story.press(one, Sail.inventory)
    expect(story.model(Inventory)).toEqual({ index: 0 })

    // The modal captures `ui.*` and `sail.steer` of its own player only.
    story.hold(one, Sail.steer, 1)
    story.hold(two, Sail.steer, 1)
    story.hold(one, Sail.boost, true)
    story.tick()
    expect(story.input(Boat, one)?.steer).toBe(0)
    expect(story.input(Boat, two)?.steer).toBe(1)
    expect(story.input(Boat, one)?.boost).toBe(true)
    expect(story.input(Inventory)?.confirm).toBe(false)

    // Confirm uses the selected item, which the boat hears as an event and the bag closes behind it.
    story.press(one, Ui.confirm)
    expect(story.model(Boat, one)?.boost).toBeGreaterThan(100)
    expect(story.model(Inventory)).toBeUndefined()
    expect(story.events.some(event => event.tag === "Used")).toBe(true)
  }))
})

describe("harbor rush, on a session", () => {
  const steer = (game: Session.Running, player: string) => {
    const node = (suffix: string) => game.state.nodes.find(at => at.path.endsWith(suffix))?.model
    const boat = node(`Boat:${player}`) as { x: number; y: number; heading: number; rounded: number } | undefined
    const course = node("Course") as { buoys: readonly { x: number; y: number }[] } | undefined
    if (!boat || !course) return Input.neutral
    const buoy = course.buoys[boat.rounded % course.buoys.length]!
    const wanted = Math.atan2(buoy.y - boat.y, buoy.x - boat.x)
    const off = Math.atan2(Math.sin(wanted - boat.heading), Math.cos(wanted - boat.heading))
    return {
      actions: { [Sail.steer.id]: Math.max(-1, Math.min(1, off * 30)), [Sail.throttle.id]: 1 },
      groups: [], messages: []
    } satisfies Input.Frame
  }

  /** A real race on a local session, recorded in replay format 9. */
  const sailed = (ticks: number) => Effect.gen(function*() {
    const game = yield* Session.run(Session.local(RaceLogic, { seats: 2, seed: 7, props: { laps: 1 } }), {
      record: true, checkpointInterval: 25
    })
    for (let at = 0; at < ticks; at++) {
      yield* game.tick({ "0": steer(game, "0"), "1": steer(game, "1") })
    }
    return game
  })

  it.effect("replays a recorded race, and the same race from a serialized checkpoint", () => Effect.gen(function*() {
    const game = yield* sailed(400)
    const played = game.confirmed
    expect((game.state.nodes.find(node => node.path === "Race/Boat:0")!.model as { rounded: number }).rounded)
      .toBeGreaterThan(0)

    const tape = yield* Replay.decode(Replay.encode(game.recording()!))
    const whole = yield* Replay.run(RaceLogic, tape)
    expect(whole.state).toEqual(played)
    expect(whole.diverged).toEqual([])

    // Every anchor in the recording is a format 5 checkpoint that reaches the same end on its own.
    const anchors = tape.ticks.flatMap((entry, index) =>
      entry.checkpoint === undefined ? [] : [tape.start + index + 1])
    expect(anchors.length).toBeGreaterThan(4)
    for (const anchor of anchors) {
      const sought = yield* Replay.run(RaceLogic, tape, { at: anchor, seek: true })
      expect(sought.tick).toBe(anchor)
      expect(sought.checkpoint).toEqual(tape.ticks[anchor - tape.start - 1]!.checkpoint)
    }
    const resumed = yield* Replay.run(RaceLogic, tape, { at: tape.start + tape.ticks.length, seek: true })
    expect(resumed.hash).toBe(whole.hash)
  }))
})
