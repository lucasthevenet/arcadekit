/**
 * What a page asks its room for and what it makes of the answer: which room it is in as it goes on to another one,
 * which game and props it asks the room to play, and how far ahead the room lets it predict.
 *
 * `session-link.test.ts` covers one room and its link. Here every room has a match of its own.
 */
import { Deferred, Effect, Layer, Option, Schema, Scope } from "effect"
import { describe, expect, it } from "vitest"
import { Input, Node, Session } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Replica } from "arcadekit/replication"
import { SessionHost } from "arcadekit/server"
import { Story, TestNetwork } from "arcadekit/testing"
import { Transport } from "arcadekit/transport"

const signature = "joining/1"

class Race extends Node.Service<Race>()("Race", {
  props: Schema.Struct({ course: Schema.String }),
  make: Effect.fnUntraced(function*({ course }) {
    const ticks = yield* Node.state(0)
    yield* Node.process(ticks.update(n => n + 1))
    return { course, ticks: ticks.get }
  })
}) {}
const Races = Node.simulation(Race)
/** The same match for a page that may not simulate it. */
const Board = Replica.define({ name: "Board", version: 1, shared: Schema.String })
const projected = Board.project(Races, { shared: ({ read }) => read(race => race.course) })

const online = (room: string) => Session.online(Races, { room, seats: 2, props: { course: "?" } })

/** Cheers for one match, and counts for how long. */
class Crowd extends Node.Service<Crowd>()("Crowd", {
  make: Effect.fnUntraced(function*() {
    const ticks = yield* Node.state(0)
    yield* Node.process(ticks.update(n => n + 1))
    return { ticks: ticks.get }
  })
}) {}

/** A table is in one room, where it plays a match or is only shown it. Going on to another room takes a new table. */
class Table extends Node.Service<Table>()("Table", {
  make: Effect.fnUntraced(function*({ room, shown }: { readonly room: string; readonly shown: boolean }) {
    yield* Crowd.add("Crowd")
    if (shown) {
      const { link, model } = yield* Session.add("Match", Session.replica(Board, { room }))
      return { link, course: Effect.map(model, Option.map(board => board.shared)) }
    }
    const { link, read } = yield* Session.add("Match", online(room))
    return { link, course: read(race => race.course) }
  })
}) {}

/** A page that sits in the room it was last told to go to. */
class Hall extends Node.Service<Hall>()("Hall", {
  make: Effect.fnUntraced(function*({ shown }: { readonly shown: boolean }) {
    const tables = yield* Node.group("Tables", Table)
    yield* tables.spawn({ room: "harbor", shown })
    return {
      move: (room: string) => Effect.andThen(tables.free(), Effect.asVoid(tables.spawn({ room, shown }))),
      link: Effect.flatMap(tables.all, ([table]) => table!.link),
      course: Effect.flatMap(tables.all, ([table]) => Effect.map(table!.course, Option.getOrUndefined))
    }
  })
}) {}
const hall = (shown = false) =>
  Effect.map(Story.run(Browser.node(Hall, h => h.div.children("hall")), { actions: [], props: { shown } }), story => ({
    story, tick: story.tick, move: (room: string) => story.click(Hall, hall => hall.move(room)),
    link: story.read(hall => hall.link), course: story.read(hall => hall.course)
  }))

/** Rooms by name, each with a match of its own on the course it is named after. A room takes a moment to answer. */
function town(options: { readonly replicated?: boolean; readonly answer?: Effect.Effect<void> } = {}) {
  const hosts = new Map<string, SessionHost.Host>()
  const asked: string[] = [], left: string[] = []
  const layer = Layer.succeed(Session.Transport)(Session.Transport.of({
    join: room => Effect.gen(function*() {
      asked.push(room)
      yield* Effect.addFinalizer(() => Effect.sync(() => void left.push(room)))
      yield* options.answer ?? Effect.sleep("1 millis")
      const [here, there] = yield* Transport.pair()
      const host = yield* SessionHost.host(
        Session.online(Races, { room, seats: 2, props: { course: room } }),
        { match: room, signature, authority: "1", ...(options.replicated && { replication: projected }) }
      )
      yield* host.serve("0", there)
      hosts.set(room, host)
      return { connection: here, member: "0", signature }
    })
  }))
  /** One tick of every match that is open. */
  const beat = Effect.suspend(() => Effect.forEach(hosts.values(), host =>
    Effect.orDie(host.advance({ "1": Input.neutral })), { discard: true }))
  return { layer, asked, left, beat }
}
type Town = ReturnType<typeof town>

/** Let the rooms run without a tick of the page, so that an answer lands between two of its ticks. */
const wait = (at: Town) => Effect.gen(function*() {
  for (let i = 0; i < 10; i++) {
    yield* at.beat
    yield* Effect.sleep("1 millis")
  }
})

describe("a page that goes on to another room", () => {
  for (const [name, shown] of [["a match it runs", false], ["a match it is shown", true]] as const) {
    it(`leaves the old room and joins the new one: ${name}`, () => {
      const rooms = town({ replicated: shown })
      return Effect.runPromise(Effect.scoped(Effect.gen(function*() {
        const page = yield* hall(shown)
        yield* page.tick()
        yield* wait(rooms)
        yield* page.tick(5)
        expect(yield* page.link).toMatchObject({ room: "harbor", status: "live" })
        expect(yield* page.course).toBe("harbor")
        expect(yield* page.story.look(Crowd, crowd => crowd.ticks)).toBe(6)
        expect(rooms.asked).toEqual(["harbor"])

        yield* page.move("reef/2")
        yield* page.tick()
        // The old match is gone at once, and the page says that it waits for the new one.
        expect(yield* page.link).toMatchObject({ room: "reef/2", status: "connecting" })
        expect(yield* page.course).toBeUndefined()
        yield* wait(rooms)
        yield* page.tick(2)
        expect(rooms.asked).toEqual(["harbor", "reef/2"])
        expect(rooms.left).toEqual(["harbor"])
        expect(yield* page.link).toMatchObject({ room: "reef/2", status: "live" })
        expect(yield* page.course).toBe("reef/2")
        // What stood around the old match went with it, although the new match arrived before the next tick.
        expect(yield* page.story.look(Crowd, crowd => crowd.ticks)).toBeLessThan(6)
      })).pipe(Effect.provide(rooms.layer)))
    })
  }

  it("sits in two rooms at once, whatever the rooms are called", () => {
    const rooms = town({ replicated: true })
    class Stand extends Node.Service<Stand>()("Stand", {
      make: Effect.fnUntraced(function*() {
        // The second room is called what the path of a node below the first one looks like.
        const first = yield* Session.add("First", Session.replica(Board, { room: "First" }))
        const second = yield* Session.add("Second", Session.replica(Board, { room: "First/Crowd" }))
        return { models: Effect.all([first.model, second.model]) }
      })
    }) {}
    return Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const story = yield* Story.run(Browser.node(Stand, h => h.div.children("stand")), { actions: [] })
      yield* story.tick()
      yield* wait(rooms)
      yield* story.tick(2)
      const models = yield* story.read(stand => stand.models)
      expect(models.map(Option.map(board => board.shared))).toEqual([Option.some("First"), Option.some("First/Crowd")])
    })).pipe(Effect.provide(rooms.layer)))
  })

  it("never lets the room it asked first answer for the one it asked last", () => {
    const gate = Deferred.makeUnsafe<void>()
    const rooms = town({ answer: Deferred.await(gate) })
    return Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const page = yield* hall()
      yield* page.tick()
      yield* wait(rooms)
      yield* page.move("reef")
      yield* page.tick()
      yield* wait(rooms)
      expect(rooms.asked).toEqual(["harbor", "reef"])
      yield* Deferred.succeed(gate, undefined)
      yield* wait(rooms)
      yield* page.tick(2)
      expect(rooms.left).toEqual(["harbor"])
      expect(yield* page.course).toBe("reef")
    })).pipe(Effect.provide(rooms.layer)))
  })

  it("starts afresh in a room it comes back to", () => {
    const rooms = town()
    return Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const page = yield* hall()
      const race = page.story.look(Race, ({ course, ticks }) => Effect.map(ticks, ticks => ({ course, ticks })))
      yield* page.tick()
      for (const [at, room] of ["harbor", "reef", "harbor"].entries()) {
        if (at > 0) {
          yield* page.move(room)
          yield* page.tick()
        }
        yield* wait(rooms)
        // The match is there before the page has ticked, and it is at its own start.
        expect(yield* race).toEqual({ course: room, ticks: 0 })
        yield* page.tick(3)
        expect((yield* race)?.ticks).toBeGreaterThan(0)
      }
      expect(rooms.asked).toEqual(["harbor", "reef", "harbor"])
    })).pipe(Effect.provide(rooms.layer)))
  })
})

/** A page that holds one match and shows how it stands. */
const holding = <S, R>(match: Effect.Effect<{ readonly link: Effect.Effect<S> }, never, R>) => {
  class Page extends Node.Service<Page>()("Page", { make: () => Effect.map(match, ({ link }) => ({ link })) }) {}
  return Browser.node(Page, h => h.div())
}

describe("what a room is told of the session that joins it", () => {
  /** Run a page in a room that keeps what it was asked for and never answers. */
  const ask = <A, E>(page: Effect.Effect<Story.Local<{ readonly link: Effect.Effect<A> }>, E, Scope.Scope | Session.Transport>) => {
    const asked: Session.Asked[] = []
    return Effect.scoped(Effect.gen(function*() {
      const story = yield* page
      yield* story.tick()
      for (let i = 0; i < 10; i++) yield* Effect.yieldNow
      yield* story.tick()
      return { asked, link: yield* story.read(page => page.link) }
    })).pipe(
      Effect.provideService(Session.Transport, {
        join: (_, wanted) => Effect.suspend(() => {
          asked.push(wanted)
          return Effect.never
        })
      }),
      Effect.runPromise
    )
  }

  it("is the name of the game, and its props as their schema writes them", async () => {
    const Stakes = Schema.Struct({ prize: Schema.BigInt, limit: Schema.Number, laps: Schema.optionalKey(Schema.Int) })
    class Sprint extends Node.Service<Sprint>()("Sprint", { props: Stakes, make: () => Effect.void }) {}
    // Neither is a value JSON has.
    const props = { prize: 9007199254740993n, limit: Infinity }
    const page = holding(Session.add("Match", Session.online(Node.simulation(Sprint), { room: "reef", props })))
    const { asked, link } = await ask(Story.run(page, { actions: [], seats: 2 }))
    expect(asked).toEqual([{ seats: 2, game: "Sprint", props: { prize: "9007199254740993", limit: "Infinity" } }])
    // A server reads back what the session was given.
    expect(Schema.decodeUnknownSync(Schema.toCodecJson(Stakes))(JSON.parse(JSON.stringify(asked[0]!.props)))).toEqual(props)
    expect(link).toMatchObject({ status: "connecting" })
  })

  it("is the name of the view when the session is a replica, which has no props", async () => {
    const page = holding(Session.add("Match", Session.replica(Board, { room: "reef", seats: 0 })))
    expect((await ask(Story.run(page, { actions: [] }))).asked).toEqual([{ seats: 0, game: "Board", props: {} }])
  })

  it("is never sent props that do not fit the game, and the link says why", async () => {
    const page = holding(Session.add("Match",
      Session.online(Races, { room: "reef", props: { course: 7 as unknown as string } })))
    const { asked, link } = await ask(Story.run(page, { actions: [] }))
    expect(asked).toEqual([])
    expect(link).toMatchObject({ status: "lost", reason: expect.stringContaining('["course"]') })
  })

  it("lets a server open the match its first player asks for, and nobody after that changes it", () => {
    // What a page may ask this server for.
    const Wanted = Schema.fromJsonString(Schema.toCodecJson(
      Schema.Struct({ game: Schema.Literal("Race"), props: Schema.Struct({ course: Schema.Literals(["harbor", "reef"]) }) })
    ))
    return Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const server = yield* Effect.scope
      let match: SessionHost.Host | undefined
      const enter = (room: string, connection: Transport.Connection) => Effect.gen(function*() {
        const { props } = yield* Schema.decodeUnknownEffect(Wanted)(yield* connection.receive)
        match ??= yield* SessionHost.host(Session.online(Races, { room, seats: 2, props }), {
          match: room, signature, authority: "server"
        }).pipe(Scope.provide(server))
        const seat = yield* match.admit()
        yield* connection.send(seat.player)
        yield* seat.serve(connection)
      }).pipe(Effect.onError(() => connection.close))
      const layer = Layer.succeed(Session.Transport)(Session.Transport.of({
        join: (room, { game, props }) => Effect.gen(function*() {
          const [here, there] = yield* Transport.pair()
          yield* Effect.forkIn(Effect.provideService(enter(room, there), Scope.Scope, server), server)
          yield* here.send(JSON.stringify({ game, props }))
          return { connection: here, member: yield* here.receive, signature }
        })
      }))
      /** A page whose session names this course, two of its ticks after the server has answered it. */
      const page = (course: string) => Effect.gen(function*() {
        const match = Session.add("Match", Session.online(Races, { room: "practice", props: { course } }))
        const story = yield* Story.run(holding(match), { actions: [] })
        yield* story.tick()
        for (let i = 0; i < 50; i++) yield* Effect.yieldNow
        yield* story.tick(2)
        return { course: yield* story.look(Race, race => race.course), link: yield* story.read(page => page.link) }
      }).pipe(Effect.provide(layer))

      // A client can send anything, so a course this server does not have opens nothing.
      expect(yield* page("moon")).toMatchObject({ course: undefined, link: { status: "lost" } })
      expect(match).toBeUndefined()
      expect(yield* page("reef")).toMatchObject({ course: "reef", link: { status: "live", member: "0" } })
      // The match is there already, and its own props are what every machine plays with.
      expect(yield* page("harbor")).toMatchObject({ course: "reef", link: { status: "live", member: "1" } })
    })))
  })
})

describe("the prediction window a room names", () => {
  /** A room on a link that takes nine ticks each way. The host has one window, and the page is told another or none. */
  const far = (host: number, told?: number) => {
    let match: SessionHost.Host | undefined, step: Effect.Effect<void> = Effect.void
    const layer = Layer.succeed(Session.Transport)(Session.Transport.of({
      join: room => Effect.gen(function*() {
        const link = yield* TestNetwork.pair({ latency: 9 })
        const opened = match = yield* SessionHost.host(
          Session.online(Races, { room, seats: 2, props: { course: room } }),
          { match: room, signature, authority: "1", maxPrediction: host }
        )
        yield* opened.serve("0", link.server)
        step = Effect.gen(function*() {
          link.advance()
          // Both ends read in fibers of their own.
          for (let i = 0; i < 5; i++) yield* Effect.yieldNow
          yield* Effect.orDie(opened.advance({ "1": Input.neutral }))
        })
        return {
          connection: link.client, member: "0", signature, ...(told !== undefined && { maxPrediction: told })
        }
      })
    }))
    class Page extends Node.Service<Page>()("Page", {
      make: () => Effect.map(Session.add("Match", online("harbor")), match => ({ match }))
    }) {}
    return Effect.scoped(Effect.gen(function*() {
      const story = yield* Story.run(Browser.node(Page, h => h.div()), { actions: [] })
      for (let i = 0; i < 150; i++) {
        yield* story.tick()
        yield* Effect.suspend(() => step)
        yield* Effect.yieldNow
      }
      const { link, confirmed, predicted } = yield* story.read(({ match }) => Effect.all({
        link: match.link, confirmed: match.read(race => race.ticks), predicted: match.predicted(race => race.ticks)
      }))
      return {
        link,
        ahead: Option.getOrElse(predicted, () => 0) - Option.getOrElse(confirmed, () => 0),
        /** Whether the host has the frames of the page before it confirms their ticks. */
        inTime: match!.peers.some(({ heard }) => heard >= match!.session.confirmed.tick)
      }
    })).pipe(Effect.provide(layer), Effect.runPromise)
  }

  it("is how far the page predicts, so that its frames arrive in time on a slow link", async () => {
    const wide = await far(24, 24)
    expect(wide.link).toMatchObject({ status: "live" })
    // The round trip and the two ticks of margin fit into this window, and not into the one of twelve ticks.
    expect(wide.ahead).toBeGreaterThanOrEqual(18)
    expect(wide.ahead).toBeLessThanOrEqual(24)
    expect(wide.inTime).toBe(true)
    const usual = await far(12)
    expect(usual.link).toMatchObject({ status: "live" })
    expect(usual.ahead).toBeLessThanOrEqual(12)
    expect(usual.inTime).toBe(false)
  })

  it("is refused when it is not the window of the host, and the link says so", async () => {
    expect((await far(12, 24)).link)
      .toMatchObject({ status: "lost", reason: expect.stringContaining("Expected maxPrediction 24, not 12") })
    expect((await far(24)).link)
      .toMatchObject({ status: "lost", reason: expect.stringContaining("Expected maxPrediction 12, not 24") })
  })
})
