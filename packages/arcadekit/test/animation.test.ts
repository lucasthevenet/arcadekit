import { strict as assert } from "node:assert"
import { it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { Input, Node, Player, Session } from "arcadekit"
import { Animation } from "arcadekit/animation"
import { Browser, Canvas } from "arcadekit/browser"
import { Story } from "arcadekit/testing"
import { load, save } from "../src/internal/kernel/checkpoint.js"
import { program } from "../src/internal/kernel/program.js"
import { end, flight, PostGame, Wings, WingsKeys } from "./fixtures/animation/animation.ts"

const sheet = Animation.sheet({ width: 32, height: 16, columns: 3, rows: 2, margin: 1, spacing: 2 })
const Pet = Animation.sprites({
  sheet, initial: "Idle", clips: {
    Idle: { frames: [0, { frame: 1, ticks: 1 }], ticks: 3, markers: { Blink: 3, End: 4 } },
    Run: { frames: [2, 3], ticks: 4, blend: 4, next: "Idle" },
    Sit: { frames: [4, 5], loop: false, blend: 2, markers: { Rest: 2, End: 2 } }
  }
})
const Legs = Animation.model({
  initial: "Walk",
  clips: { Walk: { ticks: 60, blend: 6, markers: { Step: [45, 15] } }, Jump: { ticks: 42.5, blend: 6, next: "Walk" } }
})
type State<D> = D extends { readonly initial: infer S } ? S : never
const brief = (state: State<typeof Pet>) => Pet.pose(state).map(({ name, frame, weight }) => [name, frame, weight])
const total = (pose: Animation.Pose) => pose.reduce((sum, { weight }) => sum + weight, 0)
const close = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-9, `${a} is not ${b}`)

it("atlas geometry includes margins and spaces and rejects cells outside the grid", () => {
  assert.deepEqual(sheet.frame(0), [1, 1, 32, 16])
  assert.deepEqual(sheet.frame(5), [69, 19, 32, 16])
  assert.deepEqual([sheet.width, sheet.height], [102, 36])
  for (const n of [-1, 6, 1.5]) assert.throws(() => sheet.frame(n))
})

it("frames of different lengths and markers follow the ticks, and a loop goes on counting", () => {
  let state = Pet.initial
  const fired: string[] = [], frames: number[] = []
  for (let i = 0; i < 8; i++) {
    frames.push(Pet.pose(state)[0]!.frame)
    const result = Pet.step(state)
    assert.equal(result.ended, null)
    fired.push(...result.markers)
    state = result.state
  }
  assert.deepEqual(frames, [0, 0, 0, 1, 0, 0, 0, 1])
  assert.deepEqual(fired, ["Blink", "End", "Blink", "End"])
  assert.deepEqual(Pet.pose(state, 0.5), [{ name: "Idle", time: 4, weight: 1, loop: true, frame: 0, region: sheet.frame(0) }])
  assert.equal(Pet.duration("Idle"), 4)
})

it("a clip fades in over those before it, which play on, and a save in the middle goes on the same", () => {
  const run = Pet.play(Pet.initial, "Run")
  assert.deepEqual(brief(run), brief(Pet.initial))
  const half = Pet.step(Pet.step(run).state).state
  assert.deepEqual(brief(half), [["Run", 2, 0.5], ["Idle", 0, 0.5]])
  const sit = Pet.play(half, "Sit")
  assert.deepEqual(brief(sit), brief(half))
  const mid = Pet.step(sit).state
  assert.deepEqual(brief(mid), [["Sit", 5, 0.5], ["Run", 2, 0.375], ["Idle", 1, 0.125]])
  const saved = Schema.decodeUnknownSync(Pet.schema)(JSON.parse(JSON.stringify(mid)))
  const result = Pet.step(saved)
  assert.deepEqual(result, Pet.step(mid))
  assert.deepEqual([result.markers, result.ended], [["Rest", "End"], "Sit"])
  assert.deepEqual(brief(result.state), [["Sit", 5, 1]])
  // It holds its last pose, and has ended once.
  assert.deepEqual(Pet.step(result.state), { state: result.state, markers: [], ended: null })
  assert.equal(Pet.play(result.state, "Sit"), result.state)
  assert.equal(Pet.play(result.state, "Sit", { restart: true })[0].time, 0)
})

it("a clip that ends goes on with the next one, whose own fade applies", () => {
  let state = Pet.play(Pet.initial, "Run", { blend: 0 })
  for (let i = 0; i < 7; i++) state = Pet.step(state).state
  const { state: idle, ended } = Pet.step(state)
  assert.equal(ended, "Run")
  assert.deepEqual(idle, Pet.initial)
  let walk = Legs.play(Legs.initial, "Jump", { blend: 0 })
  for (let i = 0; i < 43; i++) walk = Legs.step(walk).state
  assert.deepEqual(walk, [{ clip: "Walk", time: 0, blend: 6, faded: 0 }, { clip: "Jump", time: 42.5, blend: 0, faded: 0 }])
  // The jump fades out in the pose it ended in, which a save can hold.
  assert.ok(Schema.is(Legs.schema)(walk))
})

it("a fade that is interrupted on every tick stays bounded and whole", () => {
  let state = Pet.initial
  for (let i = 0; i < 200; i++) {
    state = Pet.step(Pet.play(state, i % 2 ? "Idle" : "Run", { blend: 5 })).state
    assert.ok(state.length <= 5)
    close(total(Pet.pose(state)), 1)
  }
  assert.ok(Schema.is(Pet.schema)(state))
})

it("speed moves each clip on its own, passes every marker once and leaves the fade alone", () => {
  for (const speed of [0.1, 0.7, 1 / 3, 7.3, 60, 145]) {
    let state = Legs.initial, steps = 0, ticks = 0
    while (state[0].time < 60 * 50) {
      const result = Legs.step(state, () => speed)
      steps += result.markers.length
      state = result.state
      ticks++
    }
    const { time } = state[0], turns = Math.floor(time / 60), rest = time - turns * 60
    assert.equal(steps, 2 * turns + (rest >= 15 ? 1 : 0) + (rest >= 45 ? 1 : 0), `${speed} after ${ticks} ticks`)
  }
  let state = Legs.play(Legs.initial, "Jump")
  for (let i = 0; i < 3; i++) state = Legs.step(state, clip => clip === "Walk" ? 0 : 2).state
  assert.deepEqual(state, [{ clip: "Jump", time: 6, blend: 6, faded: 3 }, { clip: "Walk", time: 0, blend: 0, faded: 0 }])
  // A clip that jumps past its end still passes the markers up to there.
  assert.deepEqual(Pet.step(Pet.play(Pet.initial, "Sit", { blend: 0 }), () => 9).markers, ["Rest", "End"])
  for (const speed of [-1, NaN, Infinity]) assert.throws(() => Legs.step(Legs.initial, () => speed), RangeError)
})

it("a part of a tick moves clips and their fades by that much, and parts add up to whole ticks", () => {
  for (const parts of [3, 7, 10, 24]) {
    let state = Legs.play(Legs.initial, "Jump")
    const heard: string[] = []
    for (let i = 0; i < 4 * parts; i++) state = Legs.step(state, undefined, 1 / parts).state
    assert.deepEqual(state, [{ clip: "Jump", time: 4, blend: 6, faded: 4 }, { clip: "Walk", time: 4, blend: 0, faded: 0 }], `${parts} parts`)
    for (let i = 0; i < 38.5 * parts; i++) {
      const result = Legs.step(state, undefined, 1 / parts)
      state = result.state
      if (result.ended) heard.push(result.ended)
    }
    assert.deepEqual([heard, state[0].clip], [["Jump"], "Walk"], `${parts} parts`)
  }
  assert.deepEqual(Legs.step(Legs.initial, undefined, 50).markers, ["Step", "Step"])
  assert.deepEqual(Legs.step(Legs.initial, undefined, 0).state, Legs.initial)
  for (const ticks of [-1, NaN, Infinity]) assert.throws(() => Legs.step(Legs.initial, undefined, ticks), RangeError)
})

it("mix moves the times and weights, and does not mix a clip with an earlier play of it", () => {
  const start = Legs.play(Legs.initial, "Jump"), one = Legs.step(start).state, two = Legs.step(one).state
  const [jump, walk] = Animation.mix(Legs.pose(one, 1), Legs.pose(two, 1), 0.5)
  close(jump!.time, 1.5)
  close(jump!.weight, 1.5 / 6)
  close(walk!.time, 1.5)
  close(walk!.weight, 4.5 / 6)
  // The first tick of a fade: the new clip was not in the pose before.
  close(total(Animation.mix(Legs.pose(start, 1), Legs.pose(one, 1), 0.25)), 1)
  // Without a fade the new clip is there at once, also when it is the same one again.
  const again = Legs.pose(Legs.play(two, "Jump", { blend: 0, restart: true }), 1)
  assert.equal(Animation.mix(Legs.pose(two, 1), again, 0.5), again)
  const over = Legs.step(Legs.play(two, "Jump", { restart: true })).state
  const names = Animation.mix(Legs.pose(two, 1), Legs.pose(over, 1), 0.5)
  close(total(names), 1)
  close(names[0]!.time, 0.5)
  close(names[1]!.time, 2.5)
})

it("clips, markers and states that make no sense are rejected", () => {
  const Wrong = (clip: object) => () => Animation.sprites({ sheet, initial: "A", clips: { A: clip as Animation.SpriteClip<"A"> } })
  for (const clip of [{ frames: [] }, { frames: [6] }, { frames: [0], loop: true, next: "A" }, { frames: [0], next: "B" },
    { frames: [0], ticks: 0 }, { frames: [0], blend: -1 }, { frames: [0], blend: 0.5 },
    { frames: [0], markers: { Late: 2 } }, { frames: [0], markers: { Early: 0 } }, { frames: [0], markers: { " ": 1 } }]) {
    assert.throws(Wrong(clip), JSON.stringify(clip))
  }
  assert.throws(() => Animation.sprites({ sheet, initial: "B" as "A", clips: { A: { frames: [0] } } }), /Unknown clip B/)
  for (const ticks of [0, -1, NaN, Infinity]) {
    assert.throws(() => Animation.model({ initial: "A", clips: { A: { ticks } } }), RangeError)
  }
  assert.throws(() => Pet.play(Pet.initial, "Fly" as "Run", { blend: 1 }), /Unknown clip Fly/)
  assert.throws(() => Pet.play(Pet.initial, "Run", { blend: -1 }), RangeError)
  const idle = { clip: "Idle", time: 0, blend: 0, faded: 0 }, valid = Schema.is(Pet.schema)
  assert.ok(valid([{ ...idle, time: 400.5 }]))
  assert.ok(valid([{ ...idle, blend: 3, faded: 2 }, idle]))
  for (const state of [[], [{ ...idle, clip: "Fly" }], [{ ...idle, time: -1 }], [{ ...idle, clip: "Run", time: 8 }],
    [{ ...idle, clip: "Sit", time: 3 }], [{ ...idle, blend: 3, faded: 1 }], [idle, idle], [{ ...idle, blend: 3, faded: 3 }, idle]]) {
    assert.ok(!valid(state), JSON.stringify(state))
  }
  assert.ok(valid([{ ...idle, blend: 3, faded: 2.5 }, idle]))
})

const you = Player.Id.make("0")
class Walker extends Node.Service<Walker>()("Walker", {
  make: Effect.gen(function*() {
    const pace = yield* Node.state(2), heard = yield* Node.state<readonly string[]>([])
    const legs = yield* Animation.add("Legs", Legs, { speed: clip => clip === "Walk" ? pace.get : 1 })
    const note = (what: string) => Effect.flatMap(legs.clip, clip => heard.update(all => [...all, `${what} in ${clip}`]))
    yield* Node.connect(Input.pressed(Wings.Flap), () => legs.play("Jump"))
    yield* Node.connect(legs.markers.Step, () => note("Step"))
    yield* Node.connect(legs.ended, clip => note(`end of ${clip}`))
    return { pose: legs.pose, clip: legs.clip, heard: heard.get }
  })
}) {}
const Walk = Node.simulation(Walker, { input: [Wings], players: 1 })

it.effect("a player steps on its own and tells its node of markers and ends", () => Effect.gen(function*() {
  const story = yield* Story.simulate(Walk)
  story.tick(30)
  assert.deepEqual(story.read(it => it.heard), ["Step in Walk", "Step in Walk"])
  close(story.read(it => it.pose)[0]!.time, 1)
  story.press(you, Wings.Flap)
  story.tick()
  assert.equal(story.read(it => it.clip), "Jump")
  story.tick(43)
  // What plays next is playing when the end is heard, and the jump has no markers of its own.
  assert.deepEqual(story.read(it => it.heard).slice(2), ["end of Jump in Walk"])
}))

it.effect("a player goes back, plays on and loads to the same commits", () => Effect.gen(function*() {
  const run = program(Walk as never, { services: yield* Effect.context<never>() })
  const players = [{ id: you, here: true }]
  const input = (tick: number) => ({ players, frames: { "0": {
    actions: tick % 7 === 3 ? { [Wings.Flap.id]: { held: true, pressed: true } } : {}, groups: []
  } } })
  const text = (commit: typeof all[number]) => JSON.stringify(save(run, commit))
  const all = [run.start(players)]
  for (let i = 0; i < 80; i++) all.push(run.tick(all.at(-1)!, input(i)))
  assert.match(save(run, all[0]!), /"type":"Animation\.Legs"/)
  for (const from of [5, 11, 47]) {
    let back = all[from]!, loaded = load(run, JSON.parse(text(back)))
    for (let i = from; i < 80; i++) {
      back = run.tick(back, input(i))
      loaded = run.tick(loaded, input(i))
    }
    assert.equal(text(back), text(all[80]!))
    assert.equal(text(loaded), text(all[80]!))
  }
}))

it.effect("a pose moves with the display, for a player of a game and for one of the page", () => Effect.gen(function*() {
  let game: Animation.Pose = [], page: Animation.Pose = []
  class View extends Node.Service<View>()("View", {
    make: ({ pose }: Node.Observed<typeof Walker>) => {
      const seen = Node.between(pose, Animation.mix)
      return Canvas.paint(() => Effect.map(seen, now => { game = now; return null }))
    }
  }) {}
  class Page extends Node.Service<Page>()("Page", {
    make: Effect.gen(function*() {
      const match = yield* Session.add("Match", Walk)
      yield* Node.follow(Walker, View, { in: match })
      const own = yield* Animation.add("Own", Legs), seen = Node.between(own.pose, Animation.mix)
      yield* Canvas.paint(() => Effect.map(seen, now => { page = now; return null }))
    })
  }) {}
  const view = Browser.surface(Page, { size: [10, 10] }), story = yield* Story.run(view).pipe(Effect.provide(Input.layer(WingsKeys)))
  yield* story.tick(10)
  const at = (alpha: number) => {
    story.paint(view, { alpha })
    return [game[0]!.time * 60, page[0]!.time * 60] as const
  }
  const [walked, own] = at(1), [walkedBefore, ownBefore] = at(0.25)
  close(walked - walkedBefore, 1.5)
  close(own - ownBefore, 0.75)
}).pipe(Effect.scoped, Effect.provide(Canvas.layer)))

it.effect("a class of the game that is called Animation is not mistaken for a player", () => Effect.gen(function*() {
  class Own extends Node.Service<Own>()("Animation", {
    make: Effect.gen(function*() {
      yield* Animation.add("Legs", Legs)
      return { mine: Effect.succeed(true) }
    })
  }) {}
  class Zoo extends Node.Service<Zoo>()("Zoo", {
    make: Effect.gen(function*() {
      yield* Own.add("Own")
      yield* Animation.add("Loose", Legs)
    })
  }) {}
  const followed: unknown[] = []
  class OwnView extends Node.Service<OwnView>()("OwnView", {
    make: ({ mine }: Node.Observed<typeof Own>) => Effect.sync(() => void followed.push(mine))
  }) {}
  class Page extends Node.Service<Page>()("Page", {
    make: Effect.gen(function*() {
      const match = yield* Session.add("Match", Node.simulation(Zoo))
      yield* Node.follow(Own, OwnView, { in: match })
    })
  }) {}
  const story = yield* Story.run(Browser.surface(Page, { size: [10, 10] }))
  yield* story.tick(2)
  assert.equal(followed.length, 1)
  assert.ok(followed[0])
}).pipe(Effect.scoped, Effect.provide(Canvas.layer)))

it.effect("the catch marker awards each on-time letter once and rejects a second jump", () => Effect.gen(function*() {
  const story = yield* Story.simulate(PostGame)
  const keeper = Player.Id.make("0")
  const ticks: number[] = []
  let seen = 0
  for (let i = 0; i < end; i++) {
    const jumping = i % flight === 26, again = i % flight === 27
    if (jumping || again) story.raise(keeper, Wings.Flap)
    story.tick()
    const facts = story.emitted.slice(seen)
    seen = story.emitted.length
    // The second flap comes mid-leap, so it is refused.
    if (again) assert.equal(facts[0]?.tag, "Busy")
    if (facts.some(fact => fact.tag === "Delivered")) ticks.push(story.state.tick)
  }
  assert.equal(story.read(post => post.score), 5)
  assert.deepEqual(ticks, [36, 108, 180, 252, 324])
}))
