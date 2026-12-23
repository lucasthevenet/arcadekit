/** Sound from a scene on the kernel: a cue is heard once per confirmed message, never twice for a prediction. */
import { strict as assert } from "node:assert"
import { it } from "@effect/vitest"
import { Effect, Layer, Schema, Scope } from "effect"
import { Input, Message, Scene, Session } from "arcadekit"
import { Asset } from "arcadekit/assets"
import { Audio } from "arcadekit/audio"
import { WebAudio } from "arcadekit/browser"
import { Browser } from "arcadekit/browser"
import { Story } from "arcadekit/testing"

const boop = Asset.sound("data:audio/wav,boop")
const ding = Asset.sound("data:audio/wav,ding")

class Hit extends Message.make("Hit", { at: Schema.Int }) {}
class Over extends Message.make("Over", {}) {}
const Sticks = Input.actions("Sticks", { Strike: Input.button() })
class Reset extends Message.make("Reset") {}

const Drum = Scene.simulation({
  name: "Drum",
  model: Schema.Struct({ hits: Schema.Int, done: Schema.Boolean }),
  input: Sticks,
  emits: [Hit, Over]
})

const DrumLogic = Drum.logic({
  init: () => ({ hits: 0, done: false }),
  on: {
    Strike: $ =>
      $.model.done ? $.model : $.evolve({ hits: hits => hits + 1 }).emit(new Hit({ at: $.model.hits + 1 }))
  },
  step: $ => $.model.hits >= 3 && !$.model.done ? $.evolve({ done: true }).emit(new Over({})) : $.model
})

const Band = Scene.local({ name: "Band", model: Schema.Int, accepts: [Reset] })
const BandLogic = Band.logic({
  uses: [Scene.optional(Drum)],
  init: () => 0,
  on: {
    Reset: $ => $.set($.model + 1),
    Drum: {
      Hit: $ => $.run(Audio.cue(boop, { bus: "effects" })),
      Over: $ => $.run(Audio.cue(ding, { bus: "effects", priority: 5 }))
    }
  },
  children: ({ model }) => ({ drum: Session.local(DrumLogic, { key: String(model) }) })
})

const BandView = Browser.scene(BandLogic).make({ view: (h, model) => h.p(String(model)) })

/** Every clip the device was asked to play, in order. */
const played = () => {
  const urls: string[] = []
  return { urls, device: Audio.silent({ trace: event => { if (event._tag === "Play") urls.push(event.url) } }) }
}

const withTree = <A, E>(
  program: Effect.Effect<A, E, Scope.Scope | Asset.Store | Audio.Mixer>, device: Layer.Layer<Audio.Mixer>
) => Effect.scoped(program).pipe(Effect.provide(Layer.merge(Asset.layer(), device)))

it.live("a local scene cues one sound for each message its session confirmed", () => {
  const { urls, device } = played()
  return withTree(
    Effect.gen(function*() {
      const story = yield* Story.run(BandView)
      yield* story.tick()
      for (let i = 0; i < 3; i++) {
        yield* story.click(Drum, Sticks.Strike)
        yield* story.tick()
      }
      yield* story.tick()
      yield* Effect.sleep(50)
      assert.deepEqual(urls, [boop.source.url, boop.source.url, boop.source.url, ding.source.url])
    }),
    device
  )
}, 10_000)

it.live("a scene that is replaced hears nothing of its old session and cues its new one", () => {
  const { urls, device } = played()
  return withTree(
    Effect.gen(function*() {
      const story = yield* Story.run(BandView)
      yield* story.tick()
      yield* story.click(Drum, Sticks.Strike)
      yield* story.tick()
      yield* story.send(Band, new Reset())
      yield* story.tick()
      yield* story.tick()
      // The new session starts at zero hits, so its first strike is a first hit again.
      yield* story.click(Drum, Sticks.Strike)
      yield* story.tick()
      yield* Effect.sleep(50)
      assert.deepEqual(urls, [boop.source.url, boop.source.url])
      assert.deepEqual(yield* story.model(Drum), { hits: 1, done: false })
    }),
    device
  )
}, 10_000)

it.live("a cue outlives the scene that started it and the tree releases it at the end", () => {
  const urls: string[] = []
  const device = Audio.silent({
    durationMs: 10_000,
    trace: event => { if (event._tag === "Play") urls.push(event.url) }
  })
  const store = Layer.merge(Asset.layer(), device)
  return Effect.scoped(Effect.gen(function*() {
    yield* Effect.scoped(Effect.gen(function*() {
      const story = yield* Story.run(BandView)
      yield* story.tick()
      yield* story.click(Drum, Sticks.Strike)
      yield* story.tick()
      yield* Effect.sleep(50)
      assert.deepEqual(urls, [boop.source.url])
      // Replacing the session unmounts the scene that cued the sound. The sound keeps playing.
      yield* story.send(Band, new Reset())
      yield* story.tick()
      yield* story.tick()
      assert.equal((yield* Audio.stats).voices, 1)
      assert.equal((yield* Asset.stats).leases, 1)
    }))
    // The tree is gone. Its cue went with it, and the clip it held is no longer leased.
    assert.equal((yield* Audio.stats).voices, 0)
    assert.equal((yield* Asset.stats).leases, 0)
  })).pipe(Effect.provide(store))
}, 10_000)

it.live("a cue whose clip cannot load reports the failure and leaves the tree ticking", () => {
  const seen: string[] = []
  const Broken = Scene.local({ name: "Broken" })
  const BrokenLogic = Broken.logic({
    uses: [Scene.optional(Drum)],
    on: {
      Drum: {
        Hit: $ =>
          $.run(Audio.cue(Asset.sound("http://127.0.0.1:1/missing.wav"), {
            onError: error => seen.push(error._tag)
          })),
        Over: $ => $.model
      }
    },
    children: () => ({ drum: Session.local(DrumLogic) })
  })
  const BrokenView = Browser.scene(BrokenLogic).make({ view: h => h.p("broken") })
  const { device } = played()
  return withTree(
    Effect.gen(function*() {
      const story = yield* Story.run(BrokenView)
      yield* story.tick()
      yield* story.click(Drum, Sticks.Strike)
      yield* story.tick()
      yield* Effect.sleep(200)
      assert.deepEqual(seen, ["AssetLoadError"])
      // The simulation kept its own count, so a dead device never stops the game.
      assert.deepEqual(yield* story.model(Drum), { hits: 1, done: false })
    }),
    device
  )
}, 10_000)

it.live("pauseWhileHidden suspends a running device and resumes only what it suspended", () => {
  const { device } = played()
  let hidden = false
  const target = new EventTarget()
  Object.defineProperty(target, "hidden", { get: () => hidden })
  const doc = target as unknown as Document
  const fire = () => doc.dispatchEvent(new globalThis.Event("visibilitychange"))
  return withTree(
    Effect.gen(function*() {
      yield* WebAudio.pauseWhileHidden(doc)
      assert.equal((yield* Audio.stats).state, "running")
      hidden = true
      fire()
      yield* Effect.sleep(10)
      assert.equal((yield* Audio.stats).state, "suspended")
      hidden = false
      fire()
      yield* Effect.sleep(10)
      assert.equal((yield* Audio.stats).state, "running")
      // A device the player suspended themselves is left alone.
      yield* Audio.suspend
      hidden = true
      fire()
      yield* Effect.sleep(10)
      hidden = false
      fire()
      yield* Effect.sleep(10)
      assert.equal((yield* Audio.stats).state, "suspended")
    }),
    device
  )
}, 10_000)
