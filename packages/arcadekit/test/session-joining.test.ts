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
import { Story, TestNetwork } from "arcadekit/testing"
import { Room } from "arcadekit/server"
import { Transport } from "arcadekit/transport"
import { type Hosted, many, openHost } from "./hosting.ts"

class Race extends Node.Service<Race>()("Race", {
  props: Schema.Struct({ course: Schema.String }),
  make: Effect.fnUntraced(function*({ course }) {
    const ticks = yield* Node.state(0)
    yield* Node.process(ticks.update(n => n + 1))
    return { course, ticks: ticks.get }
  })
}) {}
const Races = Node.simulation(Race)
/** The same match for a page that is only shown it. */
class Course extends Node.Contract<Course>()("Course", { name: Schema.String }) {}
const Board = Replica.define({ name: "Board", version: 1, nodes: [Course] })
const shown = Board.project(Races, [Replica.implement(Course, Race, ({ course }) => ({ name: course }))])

/** A page plays with the props that the room has, whatever its own are. */
const asking = (room: string) => ({ at: Session.room(room), props: { course: "?" } })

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
  make: Effect.fnUntraced(function*({ room, watches }: { readonly room: string; readonly watches: boolean }) {
    yield* Crowd.add("Crowd")
    if (watches) {
      const { link, all } = yield* Replica.watch("Match", Board, { at: Session.room(room) })
      return { link, course: Effect.map(all(Course), ([course]) => Option.map(Option.fromUndefinedOr(course), ({ name }) => name)) }
    }
    const { link, read } = yield* Session.add("Match", Races, asking(room))
    return { link, course: read(race => race.course) }
  })
}) {}

/** A page that sits in the room it was last told to go to. */
class Hall extends Node.Service<Hall>()("Hall", {
  make: Effect.fnUntraced(function*({ watches }: { readonly watches: boolean }) {
    const tables = yield* Node.group("Tables", Table)
    yield* tables.spawn({ room: "harbor", watches })
    return {
      move: (room: string) => Effect.andThen(tables.free(), Effect.asVoid(tables.spawn({ room, watches }))),
      link: Effect.flatMap(tables.all, ([table]) => table!.link),
      course: Effect.flatMap(tables.all, ([table]) => Effect.map(table!.course, Option.getOrUndefined))
    }
  })
}) {}
const hall = (watches = false) =>
  Effect.map(Story.run(Browser.node(Hall, h => h.div.children("hall")), { props: { watches } }), story => ({
    story, tick: story.tick, move: (room: string) => story.click(Hall, hall => hall.move(room)),
    link: story.read(hall => hall.link), course: story.read(hall => hall.course)
  }))

/** Rooms by name, each with a match of its own on the course it is named after. A room takes a moment to answer. */
function town(options: { readonly shows?: boolean; readonly answer?: Effect.Effect<void> } = {}) {
  const hosts = new Map<string, Hosted>()
  const asked: string[] = [], left: string[] = []
  const layer = Layer.succeed(Session.Transport)(Session.Transport.of({
    connect: room => Effect.gen(function*() {
      asked.push(room)
      yield* Effect.addFinalizer(() => Effect.sync(() => void left.push(room)))
      yield* options.answer ?? Effect.sleep("1 millis")
      const [here, there] = yield* Transport.pair()
      const host = yield* openHost(many(Races, { room, seats: 2, props: { course: room } }), { ...(options.shows && { shows: shown }) })
      yield* host.meet("0", there)
      hosts.set(room, host)
      return here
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
  for (const [name, watches] of [["a match it runs", false], ["a match it is shown", true]] as const) {
    it(`leaves the old room and joins the new one: ${name}`, () => {
      const rooms = town({ shows: watches })
      return Effect.runPromise(Effect.scoped(Effect.gen(function*() {
        const page = yield* hall(watches)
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
    const rooms = town()
    class Stand extends Node.Service<Stand>()("Stand", {
      make: Effect.fnUntraced(function*() {
        // The second room is called what the path of a node below the first one looks like.
        const first = yield* Session.add("First", Races, asking("First"))
        const second = yield* Session.add("Second", Races, asking("First/Crowd"))
        return { courses: Effect.all([first, second].map(({ read }) => read(race => race.course))) }
      })
    }) {}
    return Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const story = yield* Story.run(Browser.node(Stand, h => h.div.children("stand")))
      yield* story.tick()
      yield* wait(rooms)
      yield* story.tick(2)
      expect(yield* story.read(stand => stand.courses)).toEqual([Option.some("First"), Option.some("First/Crowd")])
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
    const asked: Pick<Room.Caller, "room" | "game" | "props" | "pass" | "seats">[] = []
    return Effect.scoped(Effect.gen(function*() {
      const story = yield* page
      yield* story.tick()
      for (let i = 0; i < 10; i++) yield* Effect.yieldNow
      yield* story.tick()
      return { asked, link: yield* story.read(page => page.link) }
    })).pipe(
      Effect.provideService(Session.Transport, {
        connect: () => Effect.gen(function*() {
          const [here, there] = yield* Transport.pair()
          yield* Effect.forkScoped(Effect.map(Room.greet(there), ({ room, game, props, pass, seats }) =>
            void asked.push({ room, game, props, pass, seats })))
          return here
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
    const page = holding(Session.add("Match", Node.simulation(Sprint), { at: Session.room("reef"), props }))
    const { asked, link } = await ask(Story.run(page).pipe(Effect.provide(Input.layerSeats([{ controls: [] }, { controls: [] }]))))
    expect(asked).toEqual([{ room: "reef", game: "Sprint", props: { prize: "9007199254740993", limit: "Infinity" }, pass: null, seats: 2 }])
    // A server reads back what the session was given.
    expect(Schema.decodeUnknownSync(Schema.toCodecJson(Stakes))(JSON.parse(JSON.stringify(asked[0]!.props)))).toEqual(props)
    expect(link).toMatchObject({ status: "connecting" })
  })

  it("asks for no seat when nobody here plays", async () => {
    const page = holding(Session.add("Match", Races, { ...asking("reef"), playing: Effect.succeed([]) }))
    expect((await ask(Story.run(page))).asked).toEqual([{ room: "reef", game: "Race", props: { course: "?" }, pass: null, seats: 0 }])
  })

  it("is the view it wants to be shown, and not the game or any props of it", async () => {
    const page = holding(Replica.watch("Match", Board, { at: Session.room("reef") }))
    expect((await ask(Story.run(page))).asked).toEqual([{ room: "reef", game: "view Board", props: {}, pass: null, seats: 1 }])
  })

  it("is never sent props that do not fit the game, and the link says why", async () => {
    const page = holding(Session.add("Match", Races, { at: Session.room("reef"), props: { course: 7 as unknown as string } }))
    const { asked, link } = await ask(Story.run(page))
    expect(asked).toEqual([])
    expect(link).toMatchObject({ status: "lost", reason: expect.stringContaining('["course"]') })
  })

  it("lets a server open the match its first player asks for, and nobody after that changes it", () => {
    // What a page may ask this server for.
    const Wanted = Schema.Struct({ course: Schema.Literals(["harbor", "reef"]) })
    return Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const server = yield* Effect.scope
      let match: Room.Room | undefined
      const enter = (connection: Transport.Connection) => Effect.gen(function*() {
        const caller = yield* Room.greet(connection), props = Schema.decodeUnknownOption(Wanted)(caller.props)
        if (Option.isNone(props)) return yield* caller.refuse("denied", "There is no such course")
        match ??= yield* Room.open(Races, { name: caller.room, props: props.value }).pipe(Scope.provide(server))
        yield* match.admit(caller)
      })
      const layer = Layer.succeed(Session.Transport)(Session.Transport.of({
        connect: () => Effect.gen(function*() {
          const [here, there] = yield* Transport.pair()
          yield* Effect.forkIn(Effect.ignore(enter(there)), server)
          return here
        })
      }))
      /** A page whose session names this course, two of its ticks after the server has answered it. */
      const page = (course: string) => Effect.gen(function*() {
        const match = Session.add("Match", Races, { at: Session.room("practice"), props: { course } })
        const story = yield* Story.run(holding(match))
        yield* story.tick()
        for (let i = 0; i < 50; i++) yield* Effect.yieldNow
        yield* story.tick(2)
        return { course: yield* story.look(Race, race => race.course), link: yield* story.read(page => page.link) }
      }).pipe(Effect.provide(layer))

      // A client can send anything, so a course this server does not have opens nothing.
      expect(yield* page("moon")).toMatchObject({ course: undefined, link: { status: "refused", reason: "denied" } })
      expect(match).toBeUndefined()
      expect(yield* page("reef")).toMatchObject({ course: "reef", link: { status: "live", member: "0" } })
      // The match is there already, and its own props are what every machine plays with.
      expect(yield* page("harbor")).toMatchObject({ course: "reef", link: { status: "live", member: "1" } })
    })))
  })
})

describe("the prediction window a room names", () => {
  /** A room with this window on a link that takes nine ticks each way. */
  const far = (window: number) => {
    let match: Hosted | undefined, step: Effect.Effect<void> = Effect.void
    const layer = Layer.succeed(Session.Transport)(Session.Transport.of({
      connect: room => Effect.gen(function*() {
        const link = yield* TestNetwork.pair({ latency: 9 })
        const opened = match = yield* openHost(many(Races, { room, seats: 2, props: { course: room } }), { maxPrediction: window })
        yield* opened.meet("0", link.server)
        step = Effect.gen(function*() {
          link.advance()
          // Both ends read in fibers of their own.
          for (let i = 0; i < 5; i++) yield* Effect.yieldNow
          yield* Effect.orDie(opened.advance({ "1": Input.neutral }))
        })
        return link.client
      })
    }))
    class Page extends Node.Service<Page>()("Page", {
      make: () => Effect.map(Session.add("Match", Races, asking("harbor")), match => ({ match }))
    }) {}
    return Effect.scoped(Effect.gen(function*() {
      const story = yield* Story.run(Browser.node(Page, h => h.div()))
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
        inTime: match!.peers.some(({ player, heard }) => player === "0" && heard >= match!.session.confirmed.tick)
      }
    })).pipe(Effect.provide(layer), Effect.runPromise)
  }

  it("is how far the page predicts, so that its frames arrive in time on a slow link", async () => {
    const wide = await far(24)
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
})
