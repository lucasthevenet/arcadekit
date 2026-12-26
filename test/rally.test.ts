/**
 * The page of Slipstream: the practice match that stays up while the queue searches, the online match it hands
 * over to, and what cancel, leave and a lost link each release.
 */
import { Deferred, Effect, Layer, Option, Stream } from "effect"
import { expect, it } from "vitest"
import { Session } from "arcadekit"
import { Canvas } from "arcadekit/browser"
import { SessionHost } from "arcadekit/server"
import { Story } from "arcadekit/testing"
import { Transport } from "arcadekit/transport"
import { ArenaGame, Pad } from "./fixtures/rally/rally.ts"
import { Matchmaking, type News, Party, Rally, WebRally } from "./fixtures/rally/rally-page.ts"

/** The page of the game, running without a display. */
type Page = Story.Local<typeof Rally.Service>

const signature = "slipstream/1"

/**
 * A queue that answers only when the case says so, and a room on an in-process pair. The search holds its
 * reservation, so canceling it is what gives the room back; the match ends when the page lets go of the link.
 */
function queueing() {
  const counts = { searches: 0, released: 0, parties: 0 }
  const rooms = new Map<string, {
    readonly connection: Transport.Connection
    readonly member: string | null
    readonly over: Deferred.Deferred<void>
  }>()
  let asked: Deferred.Deferred<{ readonly bad: boolean }> | undefined
  let served: SessionHost.Host | undefined
  let theirs: Transport.Connection | undefined
  /** A refused room is reported once the case has looked at the link, because the page lets go of the race then. */
  const refused = Deferred.makeUnsafe<void>()
  let sequence = 0

  const layers = Layer.mergeAll(
    Canvas.layer,
    Layer.effect(Party, Effect.as(
      Effect.acquireRelease(
        Effect.sync(() => { counts.parties++ }),
        () => Effect.sync(() => { counts.parties-- })
      ),
      { id: "mint" }
    )),
    Layer.succeed(Matchmaking, {
      find: () =>
        Stream.unwrap(Effect.gen(function*() {
          counts.searches++
          const gate = yield* Deferred.make<{ readonly bad: boolean }>()
          asked = gate
          yield* Effect.addFinalizer(() => Effect.sync(() => { counts.released++ }))
          const { bad } = yield* Deferred.await(gate)
          const room = "race-" + ++sequence
          const [mine, other] = yield* Transport.pair()
          const over = yield* Deferred.make<void>()
          theirs = other
          if (bad) {
            rooms.set(room, { connection: mine, member: "0", over })
            yield* Effect.orDie(other.send("not a start packet"))
          } else {
            const host = yield* SessionHost.host(
              Session.online(ArenaGame, { props: { map: "circuit" }, room, seats: 2 }),
              { match: room, signature, maxPlayers: 2, confirmationDelay: 2 }
            )
            const seat = yield* Effect.orDie(host.admit())
            rooms.set(room, { connection: mine, member: seat.player, over })
            yield* Effect.orDie(seat.serve(other))
            served = host
          }
          // The search is also how the page hears that its match is over, and whether there was one.
          return Stream.make<News[]>({ _tag: "Found", room }).pipe(
            Stream.concat(Stream.fromEffect(Effect.gen(function*() {
              yield* Deferred.await(over)
              if (bad) yield* Deferred.await(refused)
              return { _tag: "Parted", played: !bad } as const
            })))
          )
        }))
    }),
    Layer.succeed(Session.Transport)(Session.Transport.of({
      join: room =>
        Effect.gen(function*() {
          const held = rooms.get(room)
          if (held === undefined) return yield* Effect.fail(new Transport.Failure({ reason: "closed" }))
          yield* Effect.addFinalizer(() => Effect.asVoid(Deferred.succeed(held.over, undefined)))
          return { connection: held.connection, member: held.member, signature, maxPlayers: 2 }
        })
    }))
  )

  return {
    layers,
    searches: () => counts.searches,
    released: () => counts.released,
    parties: () => counts.parties,
    host: () => served,
    /** Hand the waiting search a room. `bad` answers the page's join with nonsense instead of a start packet. */
    offer: (bad = false) =>
      Effect.suspend(() => asked === undefined ? Effect.void : Effect.asVoid(Deferred.succeed(asked, { bad }))),
    /** Say that the room refused the page. */
    refuse: Effect.asVoid(Deferred.succeed(refused, undefined)),
    /** Break the link from the room's side, the way a socket drops. */
    cut: Effect.suspend(() => theirs === undefined ? Effect.void : theirs.close)
  }
}

type Queue = ReturnType<typeof queueing>

/** One tick of the page and one of the room it is talking to. */
const beat = (story: Page, queue: Queue) =>
  Effect.gen(function*() {
    yield* story.tick()
    const host = queue.host()
    if (host !== undefined) yield* Effect.orDie(host.advance())
    yield* Effect.sleep("2 millis")
  })

/** Beat until the condition holds. The room answers off the clock, so nothing here sleeps a set time and asserts. */
const until = (story: Page, queue: Queue, holds: () => boolean) =>
  Effect.gen(function*() {
    for (let at = 0; at < 300 && !holds(); at++) yield* beat(story, queue)
    expect(holds()).toBe(true)
  })

/** Beat a set number of times, for the rules that are about what has not changed. */
const settle = Effect.fnUntraced(function*(story: Page, queue: Queue, times: number) {
  for (let at = 0; at < times; at++) yield* beat(story, queue)
})

/** Beat until what the page reads passes, and answer with what it read. */
const awaits = <A>(story: Page, queue: Queue, read: Effect.Effect<A>, done: (seen: A) => boolean) =>
  Effect.gen(function*() {
    let seen = yield* read
    for (let at = 0; at < 300 && !done(seen); at++) {
      yield* beat(story, queue)
      seen = yield* read
    }
    return seen
  })

/** One of the two matches the page holds, practice or race. */
const matchOf = (rally: typeof Rally.Service, slot: "practice" | "race") =>
  Effect.map(slot === "practice" ? rally.practice : rally.race, held => held?.match)

const status = (story: Page, slot: "practice" | "race") =>
  story.read(Effect.fnUntraced(function*(rally) {
    const match = yield* matchOf(rally, slot)
    return match && (yield* match.link).status
  }))

/** Beat until the race's link reads one of these statuses, and answer with what it read. */
const reaches = (story: Page, queue: Queue, wanted: ReadonlySet<string>) =>
  awaits(story, queue, status(story, "race"), seen => seen !== undefined && wanted.has(seen))

/** What the page says of itself: the room of its match, whether it searches, and the matches it came back from. */
const state = (story: Page) =>
  story.read(rally => Effect.all({
    room: Effect.map(rally.race, race => race?.room ?? null), searching: rally.searching, runs: rally.runs
  }))

/** Beat until the page is back in practice with no room of its own. */
const alone = (story: Page, queue: Queue) =>
  awaits(story, queue, Effect.map(state(story), ({ room }) => room), room => room === null)

const play = Effect.fnUntraced(function*(story: Page, queue: Queue) {
  yield* story.click(Rally, rally => rally.play)
  yield* until(story, queue, () => queue.searches() > 0)
})

/** The track of a match and the racers on it, or nothing before the link is live. */
const seen = (story: Page, slot: "practice" | "race") =>
  story.read(Effect.fnUntraced(function*(rally) {
    const match = yield* matchOf(rally, slot)
    if (!match) return undefined
    const [me] = yield* match.seats
    const track = yield* match.predicted(({ map, lanes }) => Effect.map(lanes, lanes => ({ map, lanes })))
    return Option.getOrUndefined(Option.map(track, track => ({
      ...track, boosts: track.lanes.find(({ player }) => player === me?.player)?.boosts
    })))
  }))

/** The boosts of the one racer the page drives in that session. */
const boosts = (story: Page, slot: "practice" | "race") => Effect.map(seen(story, slot), track => track?.boosts)

it("keeps practice playable through a search, and a cancel hands the reservation back", () => {
  const queue = queueing()
  return Effect.runPromise(Effect.scoped(Effect.gen(function*() {
    const story = yield* Story.run(WebRally, { actions: [Pad], seats: 1 })
    yield* beat(story, queue)
    expect(yield* status(story, "practice")).toBe("live")

    yield* play(story, queue)
    expect(queue.released()).toBe(0)
    // Practice is this page's own match, so it goes on taking boosts while the queue searches.
    yield* story.press(0, Pad.Boost)
    yield* settle(story, queue, 2)
    expect(yield* boosts(story, "practice")).toBe(1)
    expect(yield* status(story, "race")).toBeUndefined()

    yield* story.click(Rally, rally => rally.cancel)
    yield* until(story, queue, () => queue.released() === 1)
    expect(yield* state(story)).toEqual({ room: null, searching: false, runs: 0 })
    // The same practice is still there, with the boost it was given.
    expect(yield* boosts(story, "practice")).toBe(1)
    expect(queue.searches()).toBe(1)
  })).pipe(Effect.provide(queue.layers)))
}, 60000)

it("plays the match once its link is live and brings a fresh practice back when the link breaks", () => {
  const queue = queueing()
  return Effect.runPromise(Effect.scoped(Effect.gen(function*() {
    const story = yield* Story.run(WebRally, { actions: [Pad], seats: 1 })
    yield* beat(story, queue)
    yield* story.press(0, Pad.Boost)
    yield* settle(story, queue, 2)
    yield* play(story, queue)
    yield* queue.offer()
    yield* until(story, queue, () => queue.host() !== undefined)
    yield* until(story, queue, () => true)

    expect(yield* reaches(story, queue, new Set(["live"]))).toBe("live")
    // A racer joins in the first tick that its member plays.
    const race = yield* awaits(story, queue, seen(story, "race"), track => track?.lanes.length === 2)
    expect((yield* state(story)).room).toBe("race-1")
    // The match is the circuit, with two members on it; practice holds its last frame beside it.
    expect(race?.map).toBe("circuit")
    expect(race?.lanes.length).toBe(2)
    const held = yield* boosts(story, "practice")
    expect(held).toBe(1)

    // A boost now goes to this page's member of the match, and to nobody else's.
    yield* story.press(0, Pad.Boost)
    yield* settle(story, queue, 12)
    expect(yield* boosts(story, "race")).toBe(1)
    expect(yield* boosts(story, "practice")).toBe(held)

    yield* queue.cut
    yield* alone(story, queue)
    yield* settle(story, queue, 2)
    // A lost link ends the match, and the practice that comes back has started over.
    expect(yield* state(story)).toEqual({ room: null, searching: false, runs: 1 })
    expect(yield* status(story, "race")).toBeUndefined()
    expect(yield* boosts(story, "practice")).toBe(0)
    expect(queue.parties()).toBe(1)
  })).pipe(Effect.provide(queue.layers)))
}, 60000)

it("stays in practice when a room arrives after the search was called off", () => {
  const queue = queueing()
  return Effect.runPromise(Effect.scoped(Effect.gen(function*() {
    const story = yield* Story.run(WebRally, { actions: [Pad], seats: 1 })
    yield* beat(story, queue)
    yield* play(story, queue)
    yield* story.click(Rally, rally => rally.cancel)
    yield* until(story, queue, () => queue.released() === 1)

    // A room that arrives once the page has stopped searching is nobody's, so the page does not take it.
    yield* queue.offer()
    yield* settle(story, queue, 4)
    expect((yield* state(story)).room).toBeNull()
    expect(yield* status(story, "race")).toBeUndefined()
    expect(yield* status(story, "practice")).toBe("live")
  })).pipe(Effect.provide(queue.layers)))
}, 60000)

it("keeps practice when the room refuses the page, and reports the break on the link", () => {
  const queue = queueing()
  return Effect.runPromise(Effect.scoped(Effect.gen(function*() {
    const story = yield* Story.run(WebRally, { actions: [Pad], seats: 1 })
    yield* beat(story, queue)
    yield* story.press(0, Pad.Boost)
    yield* settle(story, queue, 2)
    expect(yield* boosts(story, "practice")).toBe(1)
    yield* play(story, queue)
    yield* queue.offer(true)

    // The page takes the room, the room answers with nonsense, and the link says so rather than throwing.
    const broken = yield* reaches(story, queue, new Set(["lost", "rejected", "desynced"]))
    expect(broken).toBe("lost")
    expect(yield* seen(story, "race")).toBeUndefined()
    yield* queue.refuse

    yield* alone(story, queue)
    expect(queue.released()).toBe(1)
    expect(yield* status(story, "practice")).toBe("live")
    // A room the page never reached was no match, so it is the same practice, with the boost it had.
    expect(yield* state(story)).toEqual({ room: null, searching: false, runs: 0 })
    expect(yield* boosts(story, "practice")).toBe(1)
    yield* story.press(0, Pad.Boost)
    yield* settle(story, queue, 3)
    expect(yield* boosts(story, "practice")).toBe(2)
  })).pipe(Effect.provide(queue.layers)))
}, 60000)

it("gives the room and the party back when the page leaves and then goes away", () => {
  const queue = queueing()
  return Effect.runPromise(Effect.gen(function*() {
    yield* Effect.scoped(Effect.gen(function*() {
      const story = yield* Story.run(WebRally, { actions: [Pad], seats: 1 })
      yield* beat(story, queue)
      expect(queue.parties()).toBe(1)
      yield* play(story, queue)
      yield* queue.offer()
      yield* until(story, queue, () => queue.host() !== undefined)
      expect(yield* reaches(story, queue, new Set(["live"]))).toBe("live")

      // Leaving is the page's own doing: it starts a practice over and keeps the party it came in with.
      yield* story.click(Rally, rally => rally.leave)
      yield* alone(story, queue)
      yield* until(story, queue, () => queue.released() === 1)
      // The search also says that the match is over, but the page has left it, and one practice is all it starts.
      yield* settle(story, queue, 3)
      expect(yield* state(story)).toEqual({ room: null, searching: false, runs: 1 })
      expect(yield* status(story, "practice")).toBe("live")
      expect(queue.parties()).toBe(1)
    }).pipe(Effect.provide(queue.layers)))
    // Dropping the page is what gives the party back.
    expect(queue.parties()).toBe(0)
    expect(queue.released()).toBe(1)
  }))
}, 60000)
