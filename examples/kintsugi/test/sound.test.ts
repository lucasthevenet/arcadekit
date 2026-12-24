import { assert, it } from "@effect/vitest"
import { Effect, Layer, Logger, type Scope } from "effect"
import { Asset } from "arcadekit/assets"
import { Audio } from "arcadekit/audio"
import { Save } from "arcadekit/save"
import { Story } from "arcadekit/testing"
import { type DuelState, type Impact, impactKinds, impactNotes, type Look } from "../src/fight/model.ts"
import { Duel, DuelLogic } from "../src/fight/duel.ts"
import { defaults } from "../src/game/game.ts"
import { measure, wave } from "../src/web/loops.ts"
import { makeServices } from "../src/web/services.ts"
import { foley } from "../src/web/foley.ts"
import { levels, volume } from "../src/web/levels.ts"
import { openProfile, Profiles } from "../src/web/profile.ts"
import { heat, layers, loops, score } from "../src/web/score.ts"
import { answer, chance, mixer, react, type Sound, takes } from "../src/web/sound.ts"
import { hall, plain, players } from "./dojo.ts"

const files = Object.fromEntries(
  Object.entries(
    import.meta.glob<string>("../public/audio/*", { query: "?inline", import: "default", eager: true })
  ).map(([path, data]) => [
    path.replace(/^.*\//, ""),
    Uint8Array.from(atob(data.slice(data.indexOf(",") + 1)), c => c.charCodeAt(0))
  ])
)
const names = Object.keys(takes) as Sound[]
const open = Story.simulate(DuelLogic, { props: plain, roster: players, seed: 7 })
const blow = (more: Partial<Impact> = {}): Impact => ({
  id: 7,
  tick: 100,
  kind: "hit",
  x: 0,
  y: 1.2,
  toward: 1,
  strength: 1,
  by: 0,
  ...more
})
const heard = (impact: Impact, looks: readonly [Look, Look] = [0, 1]) => react(impact, looks).cues.map(cue => cue.sound)

it("every take and every loop is there, nothing else is, and all of it stays small", () => {
  const wanted = [
    ...names.flatMap(name => Array.from({ length: takes[name] }, (_, i) => `${name}-${i + 1}.mp3`)),
    ...Object.keys(loops).map(name => name + ".mp3")
  ]
  assert.deepEqual(Object.keys(files).toSorted(), wanted.toSorted())
  const total = Object.values(files).reduce((sum, bytes) => sum + bytes.length, 0)
  assert.ok(total < 6.2e6, `${total} bytes`)
})

it("the body that was struck gives the sound, and not the fist", () => {
  assert.deepEqual(heard(blow({ by: 0 })), ["raku-light"])
  assert.deepEqual(heard(blow({ by: 1 })), ["porcelain-light"])
  assert.deepEqual(heard(blow({ kind: "heavy", strength: 3, by: 1 })), ["porcelain-heavy", "blow"])
  assert.deepEqual(heard(blow({ kind: "heavy", strength: 2, by: 0 }), [1, 0]), ["porcelain-heavy"])
  assert.deepEqual(heard(blow({ y: 0.24 })), ["raku-light", "splash-small"])
})

it("every kind of impact can be heard, in every strength and with every note, within what a mixer accepts", () => {
  for (const kind of impactKinds)
    for (const note of [undefined, ...impactNotes])
      for (const strength of [0, 1, 2, 3, 4]) {
        for (const by of [0, 1] as const)
          for (const x of [-9, 0, 4.6]) {
            const { cues, duck } = react(blow({ kind, strength, by, x, ...(note && { note }) }), [0, 1])
            assert.ok(cues.length > 0 && cues.length <= 5, kind)
            for (const { sound, take, gain, rate, pan, after } of cues) {
              assert.ok(take >= 1 && take <= takes[sound], sound)
              assert.ok(gain > 0 && gain < 1.8 && rate > 0.5 && rate < 1.4 && Math.abs(pan) <= 0.6 && after >= 0, sound)
            }
            if (duck) assert.ok(duck.to > 0 && duck.to < 1 && duck.hold > 0)
          }
      }
})

it("the same impact always sounds the same, and the next one does not", () => {
  assert.deepEqual(react(blow(), [0, 1]), react(blow(), [0, 1]))
  const some = Array.from({ length: 60 }, (_, id) => react(blow({ id }), [0, 1]).cues[0]!)
  assert.strictEqual(new Set(some.map(cue => cue.take)).size, takes["raku-light"])
  assert.strictEqual(new Set(some.map(cue => cue.rate)).size, some.length)
  const spread = Array.from({ length: 4000 }, (_, i) => chance(i, 3))
  assert.ok(Math.abs(spread.reduce((a, b) => a + b) / spread.length - 0.5) < 0.02)
})

it("a blow is panned to where it lands, and a heavy one pushes the music away", () => {
  const pan = (x: number) => react(blow({ x }), [0, 1]).cues[0]!.pan
  assert.ok(pan(-3) < -0.3 && pan(0) === 0 && pan(3) > 0.3)
  assert.strictEqual(react(blow(), [0, 1]).duck, undefined)
  const [light, art, broken] = [
    blow({ kind: "heavy", strength: 3 }),
    blow({ kind: "art", strength: 4 }),
    blow({ kind: "break", strength: 4 })
  ].map(impact => react(impact, [0, 1]).duck!.to)
  assert.ok(light! > art! && art! > broken!)
})

it("an Art breathes in, waits, and only then thunders with its first blow", () => {
  const [inhale, thunder] = react(blow({ kind: "art", strength: 4, by: 1 }), [0, 1]).cues
  assert.deepEqual([inhale!.sound, thunder!.sound], ["inhale", "thunder-near"])
  assert.strictEqual(inhale!.after, 0)
  assert.strictEqual(thunder!.after, ((24 + 18) * 1000) / 60)
})

it("no sound is rendered that nothing plays", () => {
  const played = new Set<string>(["gather", "swoosh-light", "swoosh-heavy", "thunder-far"])
  for (const kind of impactKinds)
    for (const by of [0, 1] as const)
      for (const strength of [0, 1, 2, 3, 4])
        for (const { sound } of react(blow({ kind, by, strength, y: 0.2 }), [0, 1]).cues) played.add(sound)
  for (const call of ["select", "confirm", "back", "round", "fight", "broken", "victory"] as const)
    for (const { sound } of answer(call, 0)) played.add(sound)
  assert.deepEqual([...played].toSorted(), names.toSorted())
})

it("calls go round their takes", () => {
  const some = [0, 1, 2, 3, 4].map(turn => answer("select", turn)[0]!.take)
  assert.deepEqual(some, [1, 2, 3, 4, 1])
  assert.strictEqual(answer("broken", 0)[0]!.sound, "ko")
})

it.effect("steps, swooshes and leaps are heard in a real fight", () =>
  Effect.gen(function* () {
    const story = yield* open
    const { hold, move, state, tap, until } = hall(story)
    until(() => state().phase === "fight")
    let before = state()
    const listen = (ticks: number) =>
      Array.from({ length: ticks }, () => {
        story.tick()
        const now = state()
        const cues = foley(before, now)
        before = now
        return cues
      }).flat()

    assert.deepEqual(listen(30), [])
    move(0, 1)
    const steps = listen(60)
    move(0, 0)
    listen(5)
    // 34 mm a tick, and two feet every 1.06 m.
    assert.ok(
      steps.length >= 3 && steps.length <= 5 && steps.every(cue => cue.sound === "step"),
      `${steps.length} steps`
    )
    tap(0, "Light")
    const [air] = foley(before, state())
    assert.strictEqual(air?.sound, "swoosh-light")
    before = state()
    listen(40)
    hold(0, "Up")
    const leap = listen(4)
    hold(0, "Up", false)
    assert.ok(leap.some(cue => cue.sound === "step"))
    assert.deepEqual(foley(before, before), [])
    assert.deepEqual(foley(undefined, before), [])
  })
)

const duelAt = Effect.map(open, story => {
  const base = story.model(Duel)!
  return (more: Partial<DuelState>, health = [1000, 1000]): DuelState => ({
    ...base,
    phase: "fight",
    ...more,
    fighters: base.fighters.map((f, i) => ({ ...f, health: health[i]! })) as unknown as DuelState["fighters"]
  })
})

it.effect("the music heats up as the bodies crack", () =>
  Effect.gen(function* () {
    const at = yield* duelAt
    assert.strictEqual(heat(at({ phase: "enter" })), 0)
    assert.strictEqual(heat(at({})), 1)
    assert.strictEqual(heat(at({}, [1000, 200])), 2)
    assert.strictEqual(heat(at({ phase: "broken" }, [1000, 0])), 0)
    for (const piece of ["title", "duel"] as const)
      for (const warm of [0, 1, 2] as const)
        for (const hush of [true, false]) {
          const gains = score(piece, warm, hush)
          assert.strictEqual(gains.length, layers[piece].length)
          assert.ok(gains[0]! > 0)
        }
    // Layers that start together only stay together if they are equally long.
    assert.strictEqual(new Set(layers.duel.map(name => loops[name])).size, 1)
  })
)

it.effect("the pieces gather once when a new round comes, and the storm mutters on its own", () =>
  Effect.gen(function* () {
    const at = yield* duelAt
    const named = (before: DuelState, now: DuelState) => foley(before, now).map(cue => cue.sound)
    assert.deepEqual(named(at({ tick: 1, phase: "broken" }), at({ tick: 2, phase: "whole" })), ["gather"])
    assert.deepEqual(named(at({ tick: 2, phase: "whole" }), at({ tick: 3, phase: "whole" })), [])
    const mutters = (round: number) =>
      Array.from({ length: 40 }, (_, i) => (i + 1) * 300).flatMap(tick =>
        named(at({ tick: tick - 1, round }), at({ tick, round }))
      )
    assert.deepEqual(mutters(2), [])
    const heard = mutters(3)
    assert.ok(heard.length > 15 && heard.length < 40 && heard.every(name => name === "thunder-far"), `${heard.length}`)
  })
)

it("loops say in their header how long they are, and it is what the score says", () => {
  for (const [name, seconds] of Object.entries(loops)) {
    assert.strictEqual(measure(files[name + ".mp3"]!)?.length, seconds * 48000, name)
  }
  assert.strictEqual(measure(new Uint8Array(600)), undefined)
  const bytes = wave([Float32Array.of(0, 0.5, -1, 0), Float32Array.of(0, 1, 2, 0)], 1, 2)
  assert.strictEqual(bytes.length, 44 + 8)
  assert.deepEqual([...new Int16Array(bytes.slice(44).buffer)], [16383, 32767, -32767, 32767])
})

it("sliders are silent at 0, full at 10 and rise all the way", () => {
  const all = Array.from({ length: 11 }, (_, i) => volume(i))
  assert.strictEqual(all[0], 0)
  assert.strictEqual(all[10], 1)
  assert.ok(all.every((v, i) => i === 0 || v > all[i - 1]!))
  assert.strictEqual(levels({ ...defaults, music: 0 }).music, 0)
  assert.strictEqual(levels({ ...defaults, music: 0 }).strikes, levels(defaults).strikes)
})

/** The services on a silent device, with a log of what it was told. */
const stage = (
  program: (
    services: Effect.Success<ReturnType<typeof makeServices>>,
    log: Audio.Trace[],
    mixer: Audio.Service
  ) => Effect.Effect<void, never, Scope.Scope>,
  {
    missing = () => false,
    ready = Effect.void,
    ...device
  }: Audio.SilentSettings & { missing?: (url: string) => boolean; ready?: Effect.Effect<void> } = {}
) => {
  const log: Audio.Trace[] = []
  const fetch = (url: string) =>
    Promise.resolve(missing(url) ? new Response(null, { status: 404 }) : new Response(new Uint8Array(8)))
  return Effect.gen(function* () {
    const services = yield* makeServices(ready)
    yield* Effect.sleep(120)
    yield* program(services, log, yield* Audio.Mixer)
  }).pipe(
    Effect.scoped,
    Effect.provide([
      Asset.layer({ fetch, retries: 0 }),
      Audio.silent({ ...mixer, durationMs: 400, trace: event => log.push(event), ...device }),
      Save.memory,
      Logger.layer([])
    ])
  )
}
const played = (log: readonly Audio.Trace[]) =>
  log.flatMap(event => (event._tag === "Play" ? [event.url.replace(/^.*\/|\.mp3$/g, "")] : []))
/** The last gain a playing voice of this name was told to reach. */
const level = (log: readonly Audio.Trace[], name: string) => {
  const start = log.findLast(event => event._tag === "Play" && event.url.endsWith(`/${name}.mp3`))
  if (start?._tag !== "Play") return undefined
  const { id, gain } = start.options
  if (log.some(event => event._tag === "Release" && event.id === id)) return undefined
  const fade = log.findLast(event => event._tag === "Fade" && event.id === id)
  return fade?._tag === "Fade" ? fade.gain : gain
}

it.live(
  "the title plays by itself, and the layers of the duel start together and follow the fight",
  () =>
    stage((services, log) =>
      Effect.gen(function* () {
        assert.deepEqual(played(log).toSorted(), ["title", "wind"])
        log.length = 0
        yield* services.music("duel")
        assert.deepEqual(played(log), ["duel-calm", "duel-fight", "duel-danger"])
        assert.deepEqual(
          ["duel-calm", "duel-fight", "duel-danger"].map(name => level(log, name)),
          [0.9, 1, 0]
        )
        const at = yield* duelAt
        yield* services.watch(at({ tick: 10 }, [1000, 90]))
        assert.strictEqual(level(log, "duel-danger"), 1)
        yield* services.music("quiet")
        assert.deepEqual(
          ["duel-calm", "duel-fight", "duel-danger"].map(name => level(log, name)),
          [0.45, 0, 0]
        )
        yield* services.music("duel")
        assert.strictEqual(level(log, "duel-fight"), 1)
        assert.strictEqual(played(log).filter(name => name === "duel-fight").length, 1)
      })
    ),
  8000
)

it.live(
  "the title ends when a duel begins, even if the calm layer is missing",
  () =>
    stage(
      (services, log) =>
        Effect.gen(function* () {
          yield* services.music("duel")
          assert.ok(!played(log).includes("duel-calm"))
          assert.ok(!level(log, "title"))
        }),
      { missing: url => url.includes("duel-calm") }
    ),
  8000
)

it.live(
  "every round brings its own weather",
  () =>
    stage((services, log) =>
      Effect.gen(function* () {
        const at = yield* duelAt
        yield* services.watch(at({ tick: 1, round: 2 }))
        assert.deepEqual([level(log, "wind"), level(log, "night"), level(log, "rain")], [0, 1, undefined])
        yield* services.watch(at({ tick: 2, round: 3 }))
        assert.deepEqual([level(log, "wind"), level(log, "night"), level(log, "rain")], [0.7, 0, 1])
      })
    ),
  8000
)

it.live(
  "bright lightning thunders sooner and louder than faint lightning",
  () =>
    stage((services, log) =>
      Effect.gen(function* () {
        log.length = 0
        yield* Effect.forkScoped(services.thunder(0))
        yield* Effect.forkScoped(services.thunder(1))
        yield* Effect.sleep(600)
        assert.strictEqual(played(log).length, 1)
        yield* Effect.sleep(700)
        const [near, far] = log.flatMap(event => (event._tag === "Play" ? [event.options.gain] : []))
        assert.ok(near! > far!)
      })
    ),
  8000
)

it.live(
  "a heavy blow ducks the music and lets it come back",
  () =>
    stage((services, log) =>
      Effect.gen(function* () {
        log.length = 0
        yield* services.strike(blow({ kind: "heavy", strength: 3 }), [0, 1])
        const gains = log.flatMap(event => (event._tag === "Bus" && event.bus === "music" ? [event.gain] : []))
        const full = levels(defaults).music
        assert.ok(Math.min(...gains) < full * 0.55)
        assert.strictEqual(gains.at(-1), full)
        assert.deepEqual(
          played(log).map(name => name.replace(/-\d$/, "")),
          ["raku-heavy", "blow"]
        )
      })
    ),
  8000
)

it.live(
  "a storm of blows stays within the voices, and the music survives it",
  () =>
    stage((services, log, device) =>
      Effect.gen(function* () {
        yield* Effect.forkScoped(
          Effect.forEach(
            Array.from({ length: 80 }),
            (_, id) => services.strike(blow({ id, kind: "heavy", strength: 4 }), [0, 1]),
            { concurrency: "unbounded" }
          )
        )
        yield* Effect.sleep(60)
        const { voices } = yield* device.stats
        assert.ok(voices > 10 && voices <= mixer.buses.strikes.maxVoices + 2, `${voices} voices`)
        assert.ok(level(log, "title")! > 0)
      })
    ),
  8000
)

it.live(
  "nothing fails while sound is locked, and the wanted music starts when it is not",
  () => {
    let open = () => {}
    const ready = Effect.promise(
      () =>
        new Promise<void>(resolve => {
          open = resolve
        })
    )
    return stage(
      (services, log, device) =>
        Effect.gen(function* () {
          yield* services.music("title")
          yield* services.call("confirm")
          yield* services.strike(blow({ kind: "parry" }), [0, 1])
          yield* services.music("duel")
          yield* services.mix({ ...defaults, muted: true })
          assert.deepEqual(played(log), [])
          yield* Effect.orDie(device.unlock)
          open()
          yield* Effect.sleep(100)
          assert.deepEqual(
            played(log).filter(name => name.startsWith("duel")),
            ["duel-calm", "duel-fight", "duel-danger"]
          )
          assert.ok(!played(log).includes("title"))
        }),
      { suspended: true, ready }
    )
  },
  8000
)

it.live(
  "a missing file costs its own sound and nothing else",
  () =>
    stage(
      (services, log) =>
        Effect.gen(function* () {
          log.length = 0
          yield* services.strike(blow({ kind: "heavy", strength: 3 }), [0, 1])
          assert.deepEqual(
            played(log).map(name => name.replace(/-\d$/, "")),
            ["blow"]
          )
          yield* services.music("duel")
          assert.deepEqual(
            played(log).filter(name => name.startsWith("duel")),
            ["duel-calm", "duel-danger"]
          )
        }),
      { missing: url => /raku|duel-fight/.test(url) }
    ),
  8000
)

/** A store that takes a moment to read, so two who change something at once really meet. */
const slow = Layer.effect(
  Save.Store,
  Effect.map(Save.makeMemory, store => ({
    ...store,
    read: (key: Save.Key, previous: boolean) => Effect.tap(store.read(key, previous), () => Effect.yieldNow)
  }))
)

it.effect("settings and wins are there again on the next visit", () =>
  Effect.gen(function* () {
    const first = yield* openProfile
    assert.deepEqual([first.settings, first.wins], [defaults, 0])
    yield* first.save({ ...defaults, music: 2 })
    yield* first.win
    const { settings, wins } = yield* openProfile
    assert.deepEqual([settings, wins], [{ ...defaults, music: 2 }, 1])
  }).pipe(Effect.provide(Save.memory))
)

it.effect("two open tabs do not lose each other's wins", () =>
  Effect.gen(function* () {
    const one = yield* openProfile
    const two = yield* openProfile
    yield* one.win
    // Both write at once, and neither knows of the other.
    yield* Effect.all([two.win, one.win, two.save({ ...defaults, muted: true })], { concurrency: "unbounded" })
    const { settings, wins } = yield* openProfile
    assert.deepEqual([settings, wins], [{ ...defaults, muted: true }, 3])
  }).pipe(Effect.provide(slow))
)

it.effect("a slider that is dragged leaves its last position", () =>
  Effect.gen(function* () {
    const page = yield* openProfile
    const steps = [6, 5, 4, 3, 2].map(sounds => page.save({ ...defaults, sounds }))
    yield* Effect.all(steps, { concurrency: "unbounded" })
    assert.strictEqual((yield* openProfile).settings.sounds, 2)
  }).pipe(Effect.provide(slow))
)

it.effect("a profile that makes no sense is no reason to stop, and the next change replaces it", () =>
  Effect.gen(function* () {
    const store = yield* Save.Store
    const json = JSON.stringify({ settings: { ...defaults, sounds: 99 }, wins: 3 })
    yield* store.compareAndSet({ name: Profiles.name, slot: "player", expectedRevision: 0, version: 1, json })
    const page = yield* openProfile
    assert.deepEqual([page.settings, page.wins], [defaults, 0])
    yield* page.win
    assert.strictEqual((yield* openProfile).wins, 1)
  }).pipe(Effect.provide(Save.memory))
)

it.effect("a browser that refuses to store anything still plays with what it has", () => {
  const refuse = Effect.fail(new Save.StorageError({ operation: "read", cause: "denied" }))
  return Effect.gen(function* () {
    const page = yield* openProfile
    assert.deepEqual([page.settings, page.wins], [defaults, 0])
    yield* page.save({ ...defaults, music: 1 })
    yield* page.win
  }).pipe(Effect.provide([
    Layer.succeed(Save.Store, Save.Store.of({ read: () => refuse, compareAndSet: () => refuse })), Logger.layer([])
  ]))
})
