/**
 * Slipstream on the scene tree: the practice match that stays up while the queue searches, the online match it hands
 * over to, and what cancel, leave and a lost link each release.
 */
import { Deferred, Effect, Layer, Stream } from "effect"
import { expect, it } from "vitest"
import { Session } from "arcadekit"
import { SessionHost } from "arcadekit/server"
import { Story } from "arcadekit/testing"
import { Transport } from "arcadekit/transport"
import {
  ArenaLogic, Found, Lounge, Matchmaking, Pad, Parted, Party, Rally
} from "../examples/rally/rally.ts"
import { WebRally } from "../examples/rally/rally-track.ts"

const signature = "slipstream/1"

/**
 * A queue that answers only when the case says so, and a room on an in-process pair. The search holds its
 * reservation, so cancelling the feed is what gives the room back; the match ends when the tree lets go of the link.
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
  let sequence = 0

  const layers = Layer.mergeAll(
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
              Session.online(ArenaLogic, { props: { map: "circuit" }, room, seats: 2 }),
              { match: room, signature, maxPlayers: 2, confirmationDelay: 2 }
            )
            const seat = yield* Effect.orDie(host.admit())
            rooms.set(room, { connection: mine, member: seat.player, over })
            yield* Effect.orDie(seat.serve(other))
            served = host
          }
          // The search is also how the page hears that its match is over, and whether there was one.
          return Stream.make(new Found({ room })).pipe(
            Stream.concat(Stream.fromEffect(Effect.as(Deferred.await(over), new Parted({ played: !bad }))))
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
    /** Hand the waiting search a room. `bad` answers the tree's join with nonsense instead of a start packet. */
    offer: (bad = false) =>
      Effect.suspend(() => asked === undefined ? Effect.void : Effect.asVoid(Deferred.succeed(asked, { bad }))),
    /** Break the link from the room's side, the way a socket drops. */
    cut: Effect.suspend(() => theirs === undefined ? Effect.void : theirs.close)
  }
}

type Queue = ReturnType<typeof queueing>

/** One tick of the page and one of the room it is talking to. */
const beat = (story: Story.Local, queue: Queue) =>
  Effect.gen(function*() {
    yield* story.tick()
    const host = queue.host()
    if (host !== undefined) yield* Effect.orDie(host.advance())
    yield* Effect.sleep("2 millis")
  })

/** Beat until the condition holds. The room answers off the clock, so nothing here sleeps a set time and asserts. */
const until = (story: Story.Local, queue: Queue, holds: () => boolean) =>
  Effect.gen(function*() {
    for (let at = 0; at < 300 && !holds(); at++) yield* beat(story, queue)
    expect(holds()).toBe(true)
  })

/** Beat a set number of times, for the rules that are about what has not changed. */
const settle = Effect.fnUntraced(function*(story: Story.Local, queue: Queue, times: number) {
  for (let at = 0; at < times; at++) yield* beat(story, queue)
})

/** Beat until what the page reads passes, and answer with what it read. */
const awaits = <A>(story: Story.Local, queue: Queue, read: Effect.Effect<A>, done: (seen: A) => boolean) =>
  Effect.gen(function*() {
    let seen = yield* read
    for (let at = 0; at < 300 && !done(seen); at++) {
      yield* beat(story, queue)
      seen = yield* read
    }
    return seen
  })

/** Beat until the race's link reads one of these statuses, and answer with what it read. */
const reaches = (story: Story.Local, queue: Queue, wanted: ReadonlySet<string>) =>
  awaits(story, queue, status(story, "race"), seen => seen !== undefined && wanted.has(seen))

/** Beat until the page is back in practice with no room of its own. */
const alone = (story: Story.Local, queue: Queue) =>
  awaits(story, queue, Effect.map(story.model(Rally), model => model?.room), room => room === null)

const play = Effect.fnUntraced(function*(story: Story.Local, queue: Queue) {
  yield* story.click(Rally, Lounge.Play({ playlist: "race" }))
  yield* until(story, queue, () => queue.searches() > 0)
})

/** What the page sees of one of its two sessions, practice or race. */
const seen = (story: Story.Local, slot: "practice" | "race") =>
  Effect.map(story.view(Rally), view => view?.children.get(slot)?.[0])

const status = (story: Story.Local, slot: "practice" | "race") =>
  Effect.map(story.view(Rally), view => view?.links.get(slot)?.status)

/** A session child hands its models back untyped, so the case names the one field it reads. */
const boostsOf = (lane: unknown): number | undefined =>
  typeof lane === "object" && lane !== null && "boosts" in lane && typeof lane.boosts === "number"
    ? lane.boosts
    : undefined

/** The boosts of the one racer the page drives in that session. */
const boosts = Effect.fnUntraced(function*(story: Story.Local, slot: "practice" | "race") {
  const view = yield* seen(story, slot)
  const mine = view?.seats[0]?.player
  if (view === undefined || mine === undefined) return undefined
  return boostsOf(view.all("Racer").get(mine))
})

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

    yield* story.click(Rally, Lounge.CancelSearch)
    yield* until(story, queue, () => queue.released() === 1)
    expect(yield* story.model(Rally)).toEqual({ room: null, searching: false, runs: 0 })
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
    const race = yield* seen(story, "race")
    expect((yield* story.model(Rally))?.room).toBe("race-1")
    // The match is the circuit, with two members on it; practice holds its last frame beside it.
    expect(race?.props).toEqual({ map: "circuit" })
    expect(race?.all("Racer").size).toBe(2)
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
    expect(yield* story.model(Rally)).toEqual({ room: null, searching: false, runs: 1 })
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
    yield* story.click(Rally, Lounge.CancelSearch)
    yield* until(story, queue, () => queue.released() === 1)

    // A room that arrives once the page has stopped searching is nobody's, so the page does not take it.
    yield* story.send(Rally, new Found({ room: "race-late" }))
    yield* settle(story, queue, 4)
    expect((yield* story.model(Rally))?.room).toBeNull()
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
    expect((yield* seen(story, "race"))).toBeUndefined()

    yield* alone(story, queue)
    expect(queue.released()).toBe(1)
    expect(yield* status(story, "practice")).toBe("live")
    // A room the page never reached was no match, so it is the same practice, with the boost it had.
    expect(yield* story.model(Rally)).toEqual({ room: null, searching: false, runs: 0 })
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
      yield* story.click(Rally, Lounge.Leave)
      yield* alone(story, queue)
      yield* until(story, queue, () => queue.released() === 1)
      // The search also says that the match is over, but the page has left it, and one practice is all it starts.
      yield* settle(story, queue, 3)
      expect(yield* story.model(Rally)).toEqual({ room: null, searching: false, runs: 1 })
      expect(yield* status(story, "practice")).toBe("live")
      expect(queue.parties()).toBe(1)
    }).pipe(Effect.provide(queue.layers)))
    // Dropping the page is what gives the party back.
    expect(queue.parties()).toBe(0)
    expect(queue.released()).toBe(1)
  }))
}, 60000)
