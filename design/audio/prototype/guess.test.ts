/**
 * What a page keeps of a prediction in its own state. The first three play for a hit that never was, on the package as it
 * is. With the marks of `guess.patch` they fail instead, and say what to write.
 */
import { Effect } from "effect"
import { expect, it } from "vitest"
import { Input, Mode, Node, Player, Session } from "arcadekit"
import { Asset } from "arcadekit/assets"
import { Browser } from "arcadekit/browser"
import { Story } from "arcadekit/testing"
import { many } from "../../../packages/arcadekit/test/hosting.ts"
import { inRoom, pressing } from "../../../packages/arcadekit/test/page-room.ts"
import * as Audio from "./audio/Audio.ts"

const Pad = Input.actions("Guess", { Hit: Input.button(), Shield: Input.button() })
const keys = Input.layer(Input.bind(Pad, { Hit: [Input.key("KeyE")], Shield: [] }))
class Arena extends Node.Service<Arena>()("GuessArena", {
  make: Effect.gen(function*() {
    const first = yield* Node.state<string | null>(null), struck = yield* Node.signal(), alight = yield* Node.state(false)
    yield* Node.connect(Player.anyone.pressed(Pad.Hit), Effect.fnUntraced(function*({ by }) {
      if ((yield* first.get) !== null) return
      yield* first.set(by)
      yield* alight.set(true)
      yield* struck.emit()
    }))
    yield* Node.connect(Player.anyone.pressed(Pad.Shield), ({ by }) => first.update(who => who ?? by))
    return { struck, alight: alight.get }
  })
}) {}
const arena = many(Node.simulation(Arena, { input: [Pad] }), { room: "room", seats: 2 })
const siren = Asset.sound("/siren.ogg")
type Seen = Node.Observed<typeof Arena>

const cases = {
  "state that a handler sets": Effect.fn(function*(arena: Seen) {
    const alarm = yield* Node.state(false)
    yield* Node.connect(arena.struck, () => alarm.set(true))
    yield* Audio.Sound.add("Siren", { clip: siren, loop: true, playing: alarm.get })
  }),
  "a mode that a handler goes to": Effect.fn(function*(arena: Seen) {
    const phase = yield* Mode.make<{ Calm: void; Alarm: void }>()("Phase", "Calm", () => ({
      Calm: Effect.void, Alarm: Audio.Sound.add("Siren", { clip: siren, loop: true })
    }))
    yield* Node.connect(arena.struck, () => phase.go("Alarm"))
  }),
  "a signal of the page that a process tells": Effect.fn(function*(arena: Seen) {
    const lit = yield* Node.signal(), was = yield* Node.state(false)
    yield* Node.process(Effect.gen(function*() {
      const now = yield* arena.alight
      if (now && !(yield* was.get)) yield* lit.emit()
      yield* was.set(now)
    }))
    yield* Audio.cue(lit, siren)
  }),
  "the same, from what is confirmed": Effect.fn(function*(arena: Seen) {
    const alarm = yield* Node.state(false), lit = yield* Node.signal(), was = yield* Node.state(false)
    yield* Node.connect(arena.struck.confirmed, () => alarm.set(true))
    yield* Node.process(Effect.gen(function*() {
      const now = (yield* Node.confirmed(arena.alight)) ?? false
      if (now && !(yield* was.get)) yield* lit.emit()
      yield* was.set(now)
    }))
    yield* Audio.cue(lit, siren)
    yield* Audio.Sound.add("Siren", { clip: siren, loop: true, playing: alarm.get, rate: Effect.map(arena.alight, alight => alight ? 2 : 1) })
  })
}
/** How many sounds started, or why the page stopped. */
const outcome = (make: (arena: Seen) => Effect.Effect<unknown, never, any>, rival: boolean) => {
  let heard = 0
  class View extends Node.Service<View>()("View", { make: (arena: Seen) => Effect.asVoid(make(arena)) as Effect.Effect<void, never, Audio.Mixer> }) {}
  class Page extends Node.Service<Page>()("Page", {
    make: Effect.gen(function*() {
      yield* Node.follow(Arena, View, { in: yield* Session.add("Arena", arena.game, { at: Session.room("room") }) })
    })
  }) {}
  const page = Story.run(Browser.node(Page, h => h.div())).pipe(
    Effect.provide([keys, Audio.silent({ trace: event => void (event._tag === "Start" && heard++) })])
  )
  let why = ""
  return inRoom(arena, page, ({ story, beat }) => Effect.gen(function*() {
    yield* Effect.orDie(story.hold(0, Pad.Hit, true))
    for (let i = 0; i < 20; i++) {
      yield* story.tick()
      yield* beat(1, rival && i === 0 ? pressing(Pad.Shield) : Input.neutral)
    }
  }).pipe(Effect.catchCause(cause => Effect.sync(() => void (why = /TypeError: (.*)/.exec(String(cause))?.[1] ?? String(cause)))))).then(() => why || heard)
}
const marks = process.env.GUESS === "marks"
for (const [name, make] of Object.entries(cases)) {
  const sure = name.startsWith("the same")
  it(`${name}, for a hit that never was`, async () => {
    const got = await outcome(make, true)
    console.log(`${name}: ${got}`)
    if (sure) expect(got).toBe(0)
    else if (marks) expect(got).toMatch(/only predicted/)
    else expect(got).toBe(1)
  })
}
it("the last one plays both for a hit that was", async () => expect(await outcome(cases["the same, from what is confirmed"], false)).toBe(2))
