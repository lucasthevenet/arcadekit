/** Saving and resuming a whole session from a local tree: autosave, resume after a reload, and a refused save. */
import { Effect, Option, Schema } from "effect"
import { describe, expect, it } from "vitest"
import { Message, Scene, Session } from "arcadekit"
import { Save } from "arcadekit/save"
import { Browser } from "arcadekit/browser"
import { Story } from "arcadekit/testing"

const Slot = Save.define("harbor-session", { version: 1, schema: Schema.String })

class Stored extends Message.make("Stored", { input: { revision: Schema.Int } }) {}
class Refused extends Message.make("Refused", { input: { why: Schema.String } }) {}

const Sea = Scene.simulation({ name: "Sea", model: Schema.Struct({ ticks: Schema.Int }) })
const SeaLogic = Sea.logic({ init: () => ({ ticks: 0 }), step: $ => $.evolve({ ticks: n => n + 1 }) })

/** A different simulation, so its checkpoint cannot be read back as this one's. */
const Sky = Scene.simulation({ name: "Sky", model: Schema.Struct({ ticks: Schema.Int }) })
const SkyLogic = Sky.logic({ init: () => ({ ticks: 0 }), step: $ => $.evolve({ ticks: n => n + 1 }) })

const Dock = Scene.local({
  name: "Dock",
  model: Schema.Struct({ revision: Schema.Int, why: Schema.String }),
  messages: [Stored, Refused]
})

/** `resume` is closed over, because the root of a tree takes no props from its host. */
const dock = (resume: string | undefined, every = 3) =>
  Dock.logic({
    init: () => ({ revision: 0, why: "" }),
    children: () => ({ sea: Session.local(SeaLogic, ...(resume === undefined ? [] : [{ resume }])) }),
    update: {
      Stored: ($, { revision }) => $.evolve({ revision }),
      Refused: ($, { why }) => $.evolve({ why })
    },
    // Autosave: the whole session, written under the revision the last write answered with.
    step: $ => {
      const saved = $.tick % every === 0 ? $.checkpoint("sea") : undefined
      if (saved === undefined) return $
      return $.run(Effect.match(
        Slot.write({ slot: "one", value: saved, expectedRevision: $.model.revision }),
        {
          onSuccess: revision => new Stored({ revision }),
          onFailure: error => new Refused({ why: error._tag })
        }
      ))
    }
  })

const screen = (resume: string | undefined, every?: number) =>
  Browser.scene(dock(resume, every)).make({ view: (h, model) => h.p.children(String(model.revision)) })

const ticksOf = (checkpoint: string) =>
  (JSON.parse(checkpoint) as { readonly nodes: readonly { readonly model: { readonly ticks: number } }[] })
    .nodes.at(-1)!.model.ticks

describe("a session checkpoint taken from a local tree", () => {
  it("autosaves and resumes after a reload", () =>
    Effect.runPromise(Effect.scoped(Effect.provide(
      Effect.gen(function*() {
        const first = yield* Story.run(screen(undefined))
        // A write runs outside the tick, so each autosave needs a turn of the scheduler before the next one.
        yield* first.tick(3)
        yield* Effect.sleep("10 millis")
        yield* first.tick(3)
        yield* Effect.sleep("10 millis")
        yield* first.tick(1)
        const written = yield* Slot.read("one")
        expect(Option.isSome(written)).toBe(true)
        const checkpoint = Option.getOrThrow(written).value
        // Ticks 3 and 6 wrote; the autosave of tick 6 is the one on disk.
        expect(ticksOf(checkpoint)).toBe(6)
        expect((yield* first.model(Dock))?.revision).toBe(2)

        // A new tree, as a reload would build it, carries on from the saved commit.
        const again = yield* Story.run(screen(checkpoint))
        expect((yield* again.model(Sea))?.ticks).toBe(6)
        yield* again.tick(2)
        expect((yield* again.model(Sea))?.ticks).toBe(8)
      }),
      Save.memory
    ))))

  it("leaves the session unmounted and says why when the checkpoint is not this logic's", () =>
    Effect.runPromise(Effect.scoped(Effect.provide(
      Effect.gen(function*() {
        // A checkpoint of another simulation: readable JSON, wrong scene.
        const other = yield* Story.run(Browser.scene(
          Scene.local({ name: "Berth" }).logic({ children: () => ({ sea: Session.local(SkyLogic) }) })
        ).make({ view: h => h.p.children("berth") }))
        yield* other.tick(2)
        const foreign = yield* other.checkpoint(Sky)

        const tree = yield* Story.run(screen(foreign!))
        yield* tree.tick(2)
        expect(yield* tree.model(Sea)).toBeUndefined()
        const link = (yield* tree.view(Dock))?.links.get("sea")
        expect(link?.status).toBe("rejected")
        expect(link?.reason).toMatch(/^InvalidCheckpoint: (?!InvalidCheckpoint)/)
      }),
      Save.memory
    ))))

  it("hands a stale revision back to the scene instead of failing the tick", () =>
    Effect.runPromise(Effect.scoped(Effect.provide(
      Effect.gen(function*() {
        // Somebody else holds revision 1 of the slot, so the tree's first write is out of date.
        yield* Slot.write({ slot: "one", value: "elsewhere", expectedRevision: 0 })
        const tree = yield* Story.run(screen(undefined))
        yield* tree.tick(3)
        yield* Effect.sleep("10 millis")
        yield* tree.tick(1)
        expect((yield* tree.model(Dock))?.why).toBe("Conflict")
        expect((yield* tree.model(Dock))?.revision).toBe(0)
      }),
      Save.memory
    ))))
})
