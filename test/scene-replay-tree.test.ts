/** A replay taken from a running tree: record one of its sessions, write it out, read it back and scrub. */
import { Effect, Schema } from "effect"
import { describe, expect, it } from "vitest"
import { Actions, Message, Scene, Session } from "arcadekit"
import { Replay } from "arcadekit/replay"
import { Screen } from "arcadekit/browser"
import { Story } from "arcadekit/testing"

const Pad = Actions.actions("replay-tree", { step: Actions.button([Actions.key("Space")]) })

class Bump extends Message.player("Bump") {}

const Tally = Scene.simulation({
  name: "Tally",
  input: { step: Pad.step },
  model: Schema.Struct({ ticks: Schema.Int, bumps: Schema.Int, pressed: Schema.Int }),
  messages: [Bump]
})
const TallyLogic = Tally.logic({
  init: () => ({ ticks: 0, bumps: 0, pressed: 0 }),
  update: { Bump: $ => $.evolve({ bumps: n => n + 1 }) },
  step: $ => $.evolve({ ticks: n => n + 1, pressed: n => $.input.step ? n + 1 : n })
})

const Desk = Scene.local({ name: "Desk" })
const DeskLogic = Desk.logic({ children: () => ({ game: Session.local(TallyLogic) }) })
const DeskView = Screen.scene(DeskLogic).make({ view: h => h.div.children("desk") })

describe("a replay recorded from a local tree", () => {
  it("reads back and lands on the same commit the tree reached", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const story = yield* Story.run(DeskView, { actions: [Pad] })
      yield* story.tick(2)
      yield* story.press(0, Pad.step)
      yield* story.send(Tally, new Bump())
      yield* story.tick(1)
      yield* story.tick(3)

      // A press holds for one tick and releases on the next, so the tree ran eight ticks in all.
      const live = yield* story.model(Tally)
      expect(live).toEqual({ ticks: 8, bumps: 1, pressed: 1 })

      // What a download writes: one string, which is what `decodeSession` takes back.
      const taken = yield* story.recording(Tally)
      expect(taken).toBeDefined()
      const written = Replay.encodeSession(taken!)
      const read = yield* Replay.decodeSession(written)

      const end = yield* Replay.run(TallyLogic, read)
      expect(end.tick).toBe(8)
      expect(end.state.nodes.at(-1)!.model).toEqual(live)
      expect(end.diverged).toEqual([])
      // The replay lands on the same bytes the session would have saved.
      expect(end.checkpoint).toEqual(yield* story.checkpoint(Tally))
    }))))

  it("scrubs to any tick, and seeking there agrees with replaying up to it", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const story = yield* Story.run(DeskView, { actions: [Pad] })
      for (let round = 0; round < 3; round++) {
        yield* story.press(0, Pad.step)
        yield* story.tick(3)
      }
      const read = yield* Replay.decodeSession(Replay.encodeSession((yield* story.recording(Tally))!))

      // Scrubbing backwards and forwards reaches the same commit either way round.
      for (const at of [1, 4, 7, 2, 15]) {
        const walked = yield* Replay.run(TallyLogic, read, { at })
        const sought = yield* Replay.run(TallyLogic, read, { at, seek: true })
        expect(walked.tick).toBe(at)
        expect(sought.checkpoint).toEqual(walked.checkpoint)
        expect((walked.state.nodes.at(-1)!.model as { ticks: number }).ticks).toBe(at)
      }
      // Every press the seat made is in the recording, so the tally at the end counts all three.
      const end = yield* Replay.run(TallyLogic, read)
      expect((end.state.nodes.at(-1)!.model as { pressed: number }).pressed).toBe(3)
    }))))

  it("refuses a tick the recording does not hold and logic the recording is not of", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const story = yield* Story.run(DeskView, { actions: [Pad] })
      yield* story.tick(2)
      const read = yield* Replay.decodeSession(Replay.encodeSession((yield* story.recording(Tally))!))

      const past = yield* Effect.flip(Replay.run(TallyLogic, read, { at: 99 }))
      expect(past._tag).toBe("InvalidReplay")

      const Other = Scene.simulation({ name: "Other", model: Schema.Struct({ ticks: Schema.Int }) })
      const OtherLogic = Other.logic({ init: () => ({ ticks: 0 }) })
      const wrong = yield* Effect.flip(Replay.run(OtherLogic, read))
      expect(wrong._tag).toBe("InvalidReplay")
    }))))
})
