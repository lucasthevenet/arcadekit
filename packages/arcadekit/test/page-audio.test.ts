/** Sound from a node of a page: a cue is heard once per confirmed message, never twice for a prediction. */
import { strict as assert } from "node:assert"
import { it } from "@effect/vitest"
import { Effect, Layer, Schema, type Scope } from "effect"
import { Input, Message, Node, Player, Session } from "arcadekit"
import { Asset } from "arcadekit/assets"
import { Audio } from "arcadekit/audio"
import { Browser, WebAudio } from "arcadekit/browser"
import { Story } from "arcadekit/testing"

const boop = Asset.sound("data:audio/wav,boop")
const ding = Asset.sound("data:audio/wav,ding")

class Hit extends Message.make("Hit", { at: Schema.Int }) {}
class Over extends Message.make("Over", {}) {}
const Sticks = Input.actions("Sticks", { Strike: Input.button() })

class Drum extends Node.Service<Drum>()("Drum", {
  make: Effect.fnUntraced(function*() {
    const hits = yield* Node.state(0), done = yield* Node.state(false)
    yield* Node.connect(Player.anyone.pressed(Sticks.Strike), Effect.fnUntraced(function*() {
      if (yield* done.get) return
      yield* hits.update(hits => hits + 1)
      yield* Node.announce(new Hit({ at: yield* hits.get }))
    }))
    yield* Node.process(Effect.gen(function*() {
      if ((yield* done.get) || (yield* hits.get) < 3) return
      yield* done.set(true)
      yield* Node.announce(new Over({}))
    }))
    return { count: Effect.all({ hits: hits.get, done: done.get }) }
  })
}) {}
const DrumGame = Node.simulation(Drum, { input: [Sticks], emits: [Hit, Over] })

/** One match, which can be replaced by the next one. */
class Stage extends Node.Service<Stage>()("Stage", {
  make: () => Effect.map(Session.add("Drum", DrumGame), match => ({ match }))
}) {}
/** The band stands above the stage and plays the sounds, so a sound outlives the match it is about. */
class Band extends Node.Service<Band>()("Band", {
  make: Effect.fnUntraced(function*() {
    const stages = yield* Node.group("Stage", Stage, ({ match }) => Effect.andThen(
      Node.connect(match.heard(Hit), () => Node.fork(Audio.cue(boop, { bus: "effects" }))),
      Node.connect(match.heard(Over), () => Node.fork(Audio.cue(ding, { bus: "effects", priority: 5 })))
    ))
    yield* stages.spawn()
    return { again: Effect.andThen(stages.free(), stages.spawn()) }
  })
}) {}
/** The tests strike with a click. */
const controls = Input.layer(Input.bind(Sticks, { Strike: [] }))
const band = Story.run(Browser.node(Band, h => h.p.children("band"))).pipe(Effect.provide(controls))

/** Every clip the device was asked to play, in order. */
const played = (durationMs?: number) => {
  const urls: string[] = []
  return {
    urls,
    device: Audio.silent({
      ...(durationMs !== undefined && { durationMs }), trace: event => { if (event._tag === "Play") urls.push(event.url) }
    })
  }
}

const withPage = <A, E>(
  program: Effect.Effect<A, E, Scope.Scope | Asset.Store | Audio.Mixer>, device: Layer.Layer<Audio.Mixer>
) => Effect.scoped(program).pipe(Effect.provide(Layer.merge(Asset.layer(), device)))

it.live("a node of the page cues one sound for each message its session confirmed", () => {
  const { urls, device } = played()
  return withPage(Effect.gen(function*() {
    const story = yield* band
    yield* story.tick()
    for (let i = 0; i < 3; i++) {
      yield* story.click(Drum, Sticks.Strike)
      yield* story.tick()
    }
    yield* story.tick()
    yield* Effect.sleep(50)
    assert.deepEqual(urls, [boop.source.url, boop.source.url, boop.source.url, ding.source.url])
  }), device)
}, 10_000)

it.live("a page that replaces its match hears nothing of the old one and cues the new one", () => {
  const { urls, device } = played()
  return withPage(Effect.gen(function*() {
    const story = yield* band
    yield* story.tick()
    yield* story.click(Drum, Sticks.Strike)
    yield* story.tick()
    yield* story.click(Band, band => band.again)
    yield* story.tick(2)
    // The new session starts at zero hits, so its first strike is a first hit again.
    yield* story.click(Drum, Sticks.Strike)
    yield* story.tick()
    yield* Effect.sleep(50)
    assert.deepEqual(urls, [boop.source.url, boop.source.url])
    assert.deepEqual(yield* story.look(Drum, drum => drum.count), { hits: 1, done: false })
  }), device)
}, 10_000)

it.live("a cue outlives the match it is about and the page releases it at the end", () => {
  const { urls, device } = played(10_000)
  return withPage(Effect.gen(function*() {
    yield* Effect.scoped(Effect.gen(function*() {
      const story = yield* band
      yield* story.tick()
      yield* story.click(Drum, Sticks.Strike)
      yield* story.tick()
      yield* Effect.sleep(50)
      assert.deepEqual(urls, [boop.source.url])
      // The match is replaced, and the band that cued the sound is still there. The sound keeps playing.
      yield* story.click(Band, band => band.again)
      yield* story.tick(2)
      assert.equal((yield* Audio.stats).voices, 1)
      assert.equal((yield* Asset.stats).leases, 1)
    }))
    // The page is gone. Its cue went with it, and the clip it held is no longer leased.
    assert.equal((yield* Audio.stats).voices, 0)
    assert.equal((yield* Asset.stats).leases, 0)
  }), device)
}, 10_000)

it.live("a cue ends with the node that forked it", () => {
  class Alarm extends Node.Service<Alarm>()("Alarm", { make: () => Node.fork(Audio.cue(ding)) }) {}
  class Room extends Node.Service<Room>()("Room", {
    make: Effect.fnUntraced(function*() {
      const alarms = yield* Node.group("Alarm", Alarm)
      return { alarm: Effect.asVoid(alarms.spawn()), calm: alarms.free() }
    })
  }) {}
  const { device } = played(10_000)
  return withPage(Effect.gen(function*() {
    const story = yield* Story.run(Browser.node(Room, h => h.p.children("room")))
    yield* story.click(Room, room => room.alarm)
    yield* Effect.sleep(50)
    assert.equal((yield* Audio.stats).voices, 1)
    yield* story.click(Room, room => room.calm)
    yield* story.tick()
    assert.equal((yield* Audio.stats).voices, 0)
    assert.equal((yield* Asset.stats).leases, 0)
  }), device)
}, 10_000)

it.live("a cue whose clip cannot load reports the failure and leaves the page ticking", () => {
  const seen: string[] = []
  const missing = Audio.cue(Asset.sound("http://127.0.0.1:1/missing.wav"), { onError: error => seen.push(error._tag) })
  class Broken extends Node.Service<Broken>()("Broken", {
    make: Effect.fnUntraced(function*() {
      const match = yield* Session.add("Drum", DrumGame)
      yield* Node.connect(match.heard(Hit), () => Node.fork(missing))
    })
  }) {}
  const { device } = played()
  return withPage(Effect.gen(function*() {
    const story = yield* Story.run(Browser.node(Broken, h => h.p.children("broken"))).pipe(Effect.provide(controls))
    yield* story.tick()
    yield* story.click(Drum, Sticks.Strike)
    yield* story.tick()
    yield* Effect.sleep(200)
    assert.deepEqual(seen, ["AssetLoadError"])
    // The game kept its own count, so a dead device never stops it.
    yield* story.tick()
    assert.deepEqual(yield* story.look(Drum, drum => drum.count), { hits: 1, done: false })
  }), device)
}, 10_000)

it.live("pauseWhileHidden suspends a running device and resumes only what it suspended", () => {
  const { device } = played()
  let hidden = false
  const target = new EventTarget()
  Object.defineProperty(target, "hidden", { get: () => hidden })
  const doc = target as unknown as Document
  const fire = () => doc.dispatchEvent(new globalThis.Event("visibilitychange"))
  return withPage(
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
