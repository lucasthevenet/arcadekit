/**
 * A page that predicts, in a room that disagrees. The page sees things that never happened, and none of them is heard.
 * Run it with `pnpm exec vitest run --config design/audio/prototype/vitest.config.ts`.
 */
import { Effect, Layer, type Scope } from "effect"
import { expect, it } from "vitest"
import { Input, Message, Node, Player, Session } from "arcadekit"
import { Asset } from "arcadekit/assets"
import { Browser } from "arcadekit/browser"
import { Story } from "arcadekit/testing"
import { many } from "../../../packages/arcadekit/test/hosting.ts"
import { inRoom, pressing, type Room } from "../../../packages/arcadekit/test/page-room.ts"
import { Audio as Today } from "arcadekit/audio"
import * as Audio from "./audio/Audio.ts"

const Pad = Input.actions("Arena", { Hit: Input.button(), Shield: Input.button() }), PadKeys = Input.bind(Pad, { Hit: [Input.key("KeyE")], Shield: [] })
class Popped extends Message.make("Popped") {}

/** A barrel that hums until it is hit. */
class Barrel extends Node.Service<Barrel>()("Barrel", {
  make: Effect.gen(function*() {
    const broken = yield* Node.signal<number>()
    return { broken }
  })
}) {}
/** What is left for the player who hit first. */
class Prize extends Node.Service<Prize>()("Prize", { make: ({ for: player }: { readonly for: string }) => Effect.succeed({ player }) }) {}
class Arena extends Node.Service<Arena>()("Arena", {
  make: Effect.gen(function*() {
    const barrels = yield* Node.group("Barrels", Barrel), prizes = yield* Node.group("Prizes", Prize), first = yield* Node.state<string | null>(null)
    const struck = yield* Node.signal<string>()
    yield* barrels.spawn()
    yield* Node.connect(Player.anyone.pressed(Pad.Hit), Effect.fnUntraced(function*({ by }) {
      if ((yield* first.get) !== null) return
      yield* first.set(by)
      yield* struck.emit(by)
      for (const barrel of yield* barrels.all) yield* barrel.broken.emit(by === "0" ? 0.25 : 0.75)
      yield* barrels.free()
      yield* prizes.spawn({ for: by })
      yield* Node.announce(new Popped())
    }))
    // A shield that came first makes every hit miss.
    yield* Node.connect(Player.anyone.pressed(Pad.Shield), ({ by }) => first.update(who => who ?? by))
    return { struck }
  })
}) {}
const arena = many(Node.simulation(Arena, { input: [Pad], emits: [Popped] }), { room: "room", seats: 2 })

/** A file that is there in Node, for the module of today. */
const sound = (name: string) => Asset.sound(`data:audio/ogg,${name}`), nameOf = (url: string) => url.split(",")[1]
const hum = sound("hum"), crack = sound("crack"), jingle = sound("jingle"), pop = sound("pop"), thud = sound("thud")
/** What the page shows and never hears. */
const seen: string[] = []
class BarrelView extends Node.Service<BarrelView>()("BarrelView", {
  make: Effect.fn(function*(barrel: Node.Observed<typeof Barrel>) {
    yield* Audio.Sound.add("Hum", { clip: hum, loop: true })
    yield* Node.connect(barrel.broken, force => Effect.sync(() => void seen.push(`broken ${force}`)))
    yield* Audio.cue(barrel.broken.confirmed, crack, force => ({ gain: force }))
  })
}) {}
class PrizeView extends Node.Service<PrizeView>()("PrizeView", {
  make: Effect.fn(function*(prize: Node.Observed<typeof Prize>) {
    seen.push(`prize for ${prize.player}`)
    yield* Audio.Sound.add("Jingle", { clip: jingle })
  })
}) {}
/** The arena stays, so nothing takes this one away before it is confirmed. */
class ArenaView extends Node.Service<ArenaView>()("ArenaView", {
  make: (arena: Node.Observed<typeof Arena>) => Audio.cue(arena.struck.confirmed, thud)
}) {}
/** The same, written with the audio module of today. */
class TodayView extends Node.Service<TodayView>()("TodayView", {
  make: Effect.fn(function*(barrel: Node.Observed<typeof Barrel>) {
    yield* Node.fork(Today.cue(hum, { loop: true }))
    yield* Node.connect(barrel.broken, force => Node.fork(Today.cue(crack, { gain: force })))
  })
}) {}
class TodayArena extends Node.Service<TodayArena>()("TodayArena", {
  make: (arena: Node.Observed<typeof Arena>) => Node.connect(arena.struck, () => Node.fork(Today.cue(thud)))
}) {}
class TodayPage extends Node.Service<TodayPage>()("TodayPage", {
  make: Effect.gen(function*() {
    const match = yield* Session.add("Arena", arena.game, { at: Session.room("room") })
    yield* Node.follow(Barrel, TodayView, { in: match })
    yield* Node.follow(Arena, TodayArena, { in: match })
  })
}) {}
class Page extends Node.Service<Page>()("Page", {
  make: Effect.gen(function*() {
    const match = yield* Session.add("Arena", arena.game, { at: Session.room("room") })
    yield* Node.follow(Barrel, BarrelView, { in: match })
    yield* Node.follow(Prize, PrizeView, { in: match })
    yield* Node.follow(Arena, ArenaView, { in: match })
    yield* Audio.cue(match.heard(Popped), pop)
  })
}) {}

const play = (test: (room: Room<unknown, typeof arena>, heard: string[]) => Effect.Effect<void, never, Scope.Scope>) => {
  const heard: string[] = []
  seen.length = 0
  const trace = (event: Audio.Trace) => {
    if (event._tag === "Start") heard.push(`${nameOf(event.url)} at ${event.gain}`)
    if (event._tag === "Stop") heard.push(`${nameOf(event.url)} stops`)
  }
  const page = Story.run(Browser.node(Page, h => h.div())).pipe(Effect.provide([Input.layer(PadKeys), Audio.silent({ trace })]))
  return inRoom(arena, page, room => test(room, heard))
}
/** Player "0" of this page hits. The rival did something a moment before, which the page does not know yet. */
const hit = ({ story, beat }: Room<unknown, typeof arena>, rival: Input.Frame = Input.neutral) => Effect.gen(function*() {
  yield* Effect.orDie(story.hold(0, Pad.Hit, true))
  for (let i = 0; i < 20; i++) {
    yield* Effect.orDie(story.tick())
    yield* beat(1, i === 0 ? rival : Input.neutral)
  }
})

it("is heard once when the guess was right", () => play((room, heard) => Effect.gen(function*() {
  yield* hit(room)
  expect(seen).toEqual(["prize for 0", "broken 0.25"])
  // The page node of the barrel was gone when its last word was confirmed.
  expect(heard).toEqual(["hum at 1", "thud at 1", "crack at 0.25", "pop at 1", "hum stops", "jingle at 1"])
})))

it("says nothing about a hit that the rival had first", () => play((room, heard) => Effect.gen(function*() {
  yield* hit(room, pressing(Pad.Hit))
  expect(seen).toEqual(["prize for 0", "broken 0.25", "prize for 1"])
  expect(heard).toEqual(["hum at 1", "thud at 1", "crack at 0.75", "pop at 1", "hum stops", "jingle at 1"])
})))

it("hums on when the barrel was not hit after all", () => play((room, heard) => Effect.gen(function*() {
  yield* hit(room, pressing(Pad.Shield))
  // The page showed a broken barrel, and then made its node once more.
  expect(seen).toEqual(["prize for 0", "broken 0.25"])
  expect(heard).toEqual(["hum at 1"])
})))

it("sounds for a hit that never was, starts the hum over and loses the crack today", () => {
  const heard: string[] = []
  const trace = (event: Today.Trace) => {
    if (event._tag === "Play") heard.push(`${nameOf(event.url)} at ${event.options.gain}`)
    if (event._tag === "Release") heard.push("one stops")
  }
  const page = Effect.flatMap(
    Layer.build(Layer.mergeAll(Input.layer(PadKeys), Asset.layer(), Today.silent({ trace, durationMs: 60_000 }))),
    device => Effect.provide(Story.run(Browser.node(TodayPage, h => h.div())), device)
  )
  return inRoom(arena, page, room => Effect.gen(function*() {
    yield* Effect.sleep("50 millis")
    yield* hit(room, pressing(Pad.Shield))
    yield* Effect.sleep("50 millis")
    expect(heard).toEqual(["hum at 1", "one stops", "thud at 1", "hum at 1"])
  }))
})
