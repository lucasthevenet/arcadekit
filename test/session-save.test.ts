/** Saving and resuming a whole session from a page: autosave, resume after a reload, and a refused save. */
import { Effect, Option, Schema } from "effect"
import { describe, expect, it } from "vitest"
import { Node, Session } from "arcadekit"
import { Save } from "arcadekit/save"
import { Browser } from "arcadekit/browser"
import { Story } from "arcadekit/testing"

const Slot = Save.define("harbor-session", { version: 1, schema: Schema.String })

const counting = Effect.gen(function*() {
  const ticks = yield* Node.state(0)
  yield* Node.process(ticks.update(n => n + 1))
  return { ticks: ticks.get }
})
class Sea extends Node.Service<Sea>()("Sea", { make: () => counting }) {}
/** A different game, so its checkpoint cannot be read back as this one's. */
class Sky extends Node.Service<Sky>()("Sky", { make: () => counting }) {}

class Dock extends Node.Service<Dock>()("Dock", {
  make: Effect.fnUntraced(function*({ resume }: { readonly resume?: string }) {
    const sea = yield* Session.add("Sea", Session.local(Node.simulation(Sea), resume === undefined ? {} : { resume }))
    const revision = yield* Node.state(0), why = yield* Node.state("")
    // Autosave: the whole session, written under the revision the last write answered with.
    yield* Node.every("50 millis", Effect.gen(function*() {
      const saved = yield* sea.checkpoint
      if (Option.isNone(saved)) return
      const write = Slot.write({ slot: "one", value: saved.value, expectedRevision: yield* revision.get })
      yield* Node.fork(Effect.matchEffect(write, { onSuccess: revision.set, onFailure: error => why.set(error._tag) }))
    }))
    return { sea, revision: revision.get, why: why.get }
  })
}) {}
const DockView = Browser.node(Dock, h => h.p.children("dock"))
const open = (resume?: string) => Story.run(DockView, { props: resume === undefined ? {} : { resume } })

const ticksOf = (checkpoint: string) =>
  (JSON.parse(checkpoint) as { readonly tree: { readonly root: { readonly cells: readonly number[] } } }).tree.root.cells[0]

describe("a session checkpoint taken from a page", () => {
  it("autosaves and resumes after a reload", () =>
    Effect.runPromise(Effect.scoped(Effect.provide(
      Effect.gen(function*() {
        const first = yield* open()
        // A write runs beside the ticks, so each autosave needs a turn of the scheduler before the next one.
        yield* first.tick(3)
        yield* Effect.sleep("10 millis")
        yield* first.tick(3)
        yield* Effect.sleep("10 millis")
        yield* first.tick(1)
        const checkpoint = Option.getOrThrow(yield* Slot.read("one")).value
        // Ticks 3 and 6 wrote; the autosave of tick 6 is the one on disk.
        expect(ticksOf(checkpoint)).toBe(6)
        expect(yield* first.read(dock => dock.revision)).toBe(2)

        // A new page, as a reload would build it, carries on from the saved commit.
        const again = yield* open(checkpoint)
        expect(yield* again.look(Sea, sea => sea.ticks)).toBe(6)
        yield* again.tick(2)
        expect(yield* again.look(Sea, sea => sea.ticks)).toBe(8)
      }),
      Save.memory
    ))))

  it("leaves the session closed and says why when the checkpoint is not this game's", () =>
    Effect.runPromise(Effect.scoped(Effect.provide(
      Effect.gen(function*() {
        // A checkpoint of another game: readable JSON, wrong tree.
        const other = yield* Session.run(Session.local(Node.simulation(Sky)))
        yield* other.tick()

        const page = yield* open(other.checkpoint())
        yield* page.tick(2)
        expect(yield* page.look(Sea, sea => sea.ticks)).toBeUndefined()
        expect(yield* page.read(dock => dock.sea.read(sea => sea.ticks))).toEqual(Option.none())
        const link = yield* page.read(dock => dock.sea.link)
        expect(link).toMatchObject({
          status: "refused", reason: "checkpoint", detail: expect.stringMatching(/^InvalidCheckpoint: (?!InvalidCheckpoint)/)
        })
      }),
      Save.memory
    ))))

  it("names the node that a save has and this build does not", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const festival = (kite: boolean) => Node.simulation(Node.Service<{ readonly Festival: true }>()("Festival", {
        make: () => kite ? Effect.asVoid(Sky.add("Kite")) : Effect.void
      }))
      const full = festival(true), bare = festival(false)
      const flight = yield* Session.run(Session.local(full))
      yield* flight.tick()
      const resume = flight.checkpoint()
      expect((yield* Session.run(Session.local(full, { resume }))).checkpoint()).toBe(resume)
      const refused = yield* Effect.flip(Session.run(Session.local(bare, { resume })))
      expect(refused._tag).toBe("InvalidCheckpoint")
      expect(refused.message).toContain("Festival has no Kite")
    }))))

  it("hands a stale revision back to the node instead of failing the tick", () =>
    Effect.runPromise(Effect.scoped(Effect.provide(
      Effect.gen(function*() {
        // Somebody else holds revision 1 of the slot, so the page's first write is out of date.
        yield* Slot.write({ slot: "one", value: "elsewhere", expectedRevision: 0 })
        const page = yield* open()
        yield* page.tick(3)
        yield* Effect.sleep("10 millis")
        yield* page.tick(1)
        expect(yield* page.read(dock => dock.why)).toBe("Conflict")
        expect(yield* page.read(dock => dock.revision)).toBe(0)
      }),
      Save.memory
    ))))
})
