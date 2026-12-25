/**
 * What a tree asks its room for and what it makes of the answer: which room it is in as its child names another one,
 * which scene and props it asks the room to play, and how far ahead the room lets it predict.
 *
 * `scene-link.test.ts` covers one room and its link. Here every room has a match of its own.
 */
import { Deferred, Effect, Layer, Schema, Scope } from "effect"
import { describe, expect, it } from "vitest"
import { Input, Message, Scene, Session } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Replica } from "arcadekit/replication"
import { SessionHost } from "arcadekit/server"
import { Story, TestNetwork } from "arcadekit/testing"
import { Transport } from "arcadekit/transport"

const signature = "joining/1"

const Race = Scene.simulation({
  name: "Race",
  props: Schema.Struct({ course: Schema.String }),
  model: Schema.Struct({ course: Schema.String, ticks: Schema.Int })
})
const RaceLogic = Race.logic({
  init: ({ props }) => ({ course: props.course, ticks: 0 }),
  step: $ => $.evolve({ ticks: n => n + 1 })
})
/** The same match for a page that may not simulate it. */
const Board = Replica.define({ name: "Board", version: 1, shared: Schema.String })
const projected = Board.project(RaceLogic, { shared: $ => $.model.course })

/** A local scene the view of a match adds, which lives as long as the match does. */
const Crowd = Scene.local({ name: "Crowd" })
const CrowdView = Browser.scene(Crowd.logic({})).make({ view: h => h.p("Cheers") })
const RaceView = Browser.scene(RaceLogic).make({ view: h => h.div(h.place(CrowdView)) })
const BoardView = Browser.scene(Board.scene).make({ view: h => h.div(h.place(CrowdView)) })

class Moved extends Message.make("Moved", { room: Schema.String }) {}
const Hall = Scene.local({ name: "Hall", accepts: [Moved], model: Schema.Struct({ room: Schema.String }) })
/** A page that plays in the room it names. The key, when there is one, never changes. */
const playing = (key?: string) =>
  Browser.scene(Hall.logic({
    init: () => ({ room: "harbor" }),
    on: { Moved: ($, { room }) => $.evolve({ room }) },
    children: ({ model: { room } }) => ({
      match: Session.online(RaceLogic, { room, seats: 2, props: { course: "?" }, ...(key !== undefined && { key }) })
    })
  })).make({ view: h => h.div(h.children.match(RaceView)) })
const watching = Browser.scene(Hall.logic({
  init: () => ({ room: "harbor" }),
  on: { Moved: ($, { room }) => $.evolve({ room }) },
  children: ({ model: { room } }) => ({ match: Session.replica(Board.scene, { room }) })
})).make({ view: h => h.div(h.children.match(BoardView)) })

/** Rooms by name, each with a match of its own on the course it is named after. */
function town(options: { readonly replicated?: boolean; readonly answer?: Effect.Effect<void> } = {}) {
  const hosts = new Map<string, SessionHost.Host>()
  const asked: string[] = [], left: string[] = []
  const layer = Layer.succeed(Session.Transport)(Session.Transport.of({
    join: room => Effect.gen(function*() {
      asked.push(room)
      yield* Effect.addFinalizer(() => Effect.sync(() => void left.push(room)))
      if (options.answer) yield* options.answer
      const [here, there] = yield* Transport.pair()
      const host = yield* SessionHost.host(
        Session.online(RaceLogic, { room, seats: 2, props: { course: room } }),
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
const courseOf = (story: Story.Local) => Effect.map(story.model(Race), race => race?.course)
const linkOf = (story: Story.Local) => Effect.map(story.view(Hall), hall => hall?.links.get("match"))

describe("a child that names another room", () => {
  for (
    const [name, page, replicated, shown] of [
      ["an online child", Story.run(playing(), { actions: [] }), false, courseOf],
      ["an online child under a key that stays", Story.run(playing("a"), { actions: [] }), false, courseOf],
      ["a replica", Story.run(watching, { actions: [] }), true,
        (story: Story.Local) => Effect.map(story.model(Board.scene.contract), board => board?.shared)]
    ] as const
  ) {
    it(`leaves the old room and joins the new one: ${name}`, () => {
      const rooms = town({ replicated })
      return Effect.runPromise(Effect.scoped(Effect.gen(function*() {
        const story = yield* page
        yield* story.tick()
        yield* wait(rooms)
        yield* story.tick(5)
        expect(yield* linkOf(story)).toMatchObject({ room: "harbor", status: "live" })
        expect(yield* shown(story)).toBe("harbor")
        expect(rooms.asked).toEqual(["harbor"])

        yield* story.send(Hall, new Moved({ room: "reef/2" }))
        yield* story.tick()
        // The old match is gone at once, and the page says that it waits for the new one.
        expect(yield* linkOf(story)).toMatchObject({ room: "reef/2", status: "connecting" })
        expect(yield* shown(story)).toBeUndefined()
        const moved = story.state.tick
        yield* wait(rooms)
        yield* story.tick(2)
        expect(rooms.asked).toEqual(["harbor", "reef/2"])
        expect(rooms.left).toEqual(["harbor"])
        expect(yield* linkOf(story)).toMatchObject({ room: "reef/2", status: "live" })
        expect(yield* shown(story)).toBe("reef/2")
        // What the view of the old match had placed went with it, although the new match arrived before the next tick.
        expect((yield* story.view(Crowd))!.mounted).toBeGreaterThan(moved)
      })).pipe(Effect.provide(rooms.layer)))
    })
  }

  it("tells two children apart by their rooms, whatever the rooms are called", () => {
    const rooms = town({ replicated: true })
    const Stand = Scene.local({ name: "Stand" })
    const StandLogic = Stand.logic({
      // The second room is called what the view of the first one places in it.
      children: () => ({
        first: Session.replica(Board.scene, { room: "reef" }), second: Session.replica(Board.scene, { room: "reef/Crowd" })
      })
    })
    const StandView = Browser.scene(StandLogic).make({
      view: h => h.div(h.children.first(BoardView), h.children.second(BoardView))
    })
    return Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const story = yield* Story.run(StandView, { actions: [] })
      yield* story.tick()
      yield* wait(rooms)
      yield* story.tick(2)
      const matches = [...(yield* story.view(Stand))!.children.values()].flat()
      expect(matches.map(({ model }) => (model as { readonly shared: string }).shared)).toEqual(["reef", "reef/Crowd"])
      expect(matches.map(({ placed }) => placed.size)).toEqual([1, 1])
    })).pipe(Effect.provide(rooms.layer)))
  })

  it("never lets the room it asked first answer for the one it asked last", () => {
    const gate = Deferred.makeUnsafe<void>()
    const rooms = town({ answer: Deferred.await(gate) })
    return Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const story = yield* Story.run(playing(), { actions: [] })
      yield* story.tick()
      yield* wait(rooms)
      yield* story.send(Hall, new Moved({ room: "reef" }))
      yield* story.tick()
      yield* wait(rooms)
      expect(rooms.asked).toEqual(["harbor", "reef"])
      yield* Deferred.succeed(gate, undefined)
      yield* wait(rooms)
      yield* story.tick(2)
      expect(rooms.left).toEqual(["harbor"])
      expect(yield* courseOf(story)).toBe("reef")
    })).pipe(Effect.provide(rooms.layer)))
  })

  it("starts afresh in a room it comes back to", () => {
    const rooms = town()
    return Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const story = yield* Story.run(playing(), { actions: [] })
      for (const room of ["harbor", "reef", "harbor"]) {
        yield* story.send(Hall, new Moved({ room }))
        yield* story.tick()
        yield* wait(rooms)
        // The match is there before the page has ticked, so there is no earlier commit of it to move on from.
        const race = yield* story.view(Race)
        expect(race?.model).toMatchObject({ course: room, ticks: 0 })
        expect(race?.previous).toBeUndefined()
        yield* story.tick(3)
        expect((yield* story.view(Race))?.previous).toMatchObject({ course: room })
      }
      expect(rooms.asked).toEqual(["harbor", "reef", "harbor"])
    })).pipe(Effect.provide(rooms.layer)))
  })
})

describe("what a room is told of the child that joins it", () => {
  const Page = Scene.local({ name: "Page" })
  /** Run a page in a room that keeps what it was asked for and never answers. */
  const ask = <E>(page: Effect.Effect<Story.Local, E, Scope.Scope | Session.Transport>) => {
    const asked: Session.Asked[] = []
    return Effect.scoped(Effect.gen(function*() {
      const story = yield* page
      yield* story.tick()
      for (let i = 0; i < 10; i++) yield* Effect.yieldNow
      yield* story.tick()
      return { asked, link: (yield* story.view(Page))?.links.get("match") }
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

  it("is the name of the scene, and its props as the schema of the scene writes them", async () => {
    const Stakes = Schema.Struct({ prize: Schema.BigInt, limit: Schema.Number, laps: Schema.optionalKey(Schema.Int) })
    const Sprint = Scene.simulation({ name: "Sprint", props: Stakes })
    // Neither is a value JSON has.
    const props = { prize: 9007199254740993n, limit: Infinity }
    const { asked, link } = await ask(Story.run(Browser.scene(Page.logic({
      children: () => ({ match: Session.online(Sprint.logic({}), { room: "reef", props }) })
    })).make({ view: h => h.div() }), { actions: [], seats: 2 }))
    expect(asked).toEqual([{ seats: 2, scene: "Sprint", props: { prize: "9007199254740993", limit: "Infinity" } }])
    // A server reads back what the child was given.
    expect(Schema.decodeUnknownSync(Schema.toCodecJson(Stakes))(JSON.parse(JSON.stringify(asked[0]!.props)))).toEqual(props)
    expect(link).toMatchObject({ status: "connecting" })
  })

  it("is the name of the view when the child is a replica, which has no props", async () => {
    expect((await ask(Story.run(Browser.scene(Page.logic({
      children: () => ({ match: Session.replica(Board.scene, { room: "reef", seats: 0 }) })
    })).make({ view: h => h.div() }), { actions: [] }))).asked).toEqual([{ seats: 0, scene: "Board", props: {} }])
  })

  it("is never sent props that do not fit the scene, and the link says why", async () => {
    const { asked, link } = await ask(Story.run(Browser.scene(Page.logic({
      children: () => ({ match: Session.online(RaceLogic, { room: "reef", props: { course: 7 as unknown as string } }) })
    })).make({ view: h => h.div() }), { actions: [] }))
    expect(asked).toEqual([])
    expect(link).toMatchObject({ status: "lost", reason: expect.stringContaining('["course"]') })
  })

  it("lets a server open the match its first player asks for, and nobody after that changes it", () => {
    // What a page may ask this server for.
    const Wanted = Schema.fromJsonString(Schema.toCodecJson(
      Schema.Struct({ scene: Schema.Literal("Race"), props: Schema.Struct({ course: Schema.Literals(["harbor", "reef"]) }) })
    ))
    return Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const server = yield* Effect.scope
      let match: SessionHost.Host | undefined
      const enter = (room: string, connection: Transport.Connection) => Effect.gen(function*() {
        const { props } = yield* Schema.decodeUnknownEffect(Wanted)(yield* connection.receive)
        match ??= yield* SessionHost.host(Session.online(RaceLogic, { room, seats: 2, props }), {
          match: room, signature, authority: "server"
        }).pipe(Scope.provide(server))
        const seat = yield* match.admit()
        yield* connection.send(seat.player)
        yield* seat.serve(connection)
      }).pipe(Effect.onError(() => connection.close))
      const layer = Layer.succeed(Session.Transport)(Session.Transport.of({
        join: (room, { scene, props }) => Effect.gen(function*() {
          const [here, there] = yield* Transport.pair()
          yield* Effect.forkIn(Effect.provideService(enter(room, there), Scope.Scope, server), server)
          yield* here.send(JSON.stringify({ scene, props }))
          return { connection: here, member: yield* here.receive, signature }
        })
      }))
      /** A page whose child names this course, two of its ticks after the server has answered it. */
      const page = (course: string) => Effect.gen(function*() {
        const story = yield* Story.run(Browser.scene(Page.logic({
          children: () => ({ match: Session.online(RaceLogic, { room: "practice", props: { course } }) })
        })).make({ view: h => h.div() }), { actions: [] })
        yield* story.tick()
        for (let i = 0; i < 50; i++) yield* Effect.yieldNow
        yield* story.tick(2)
        return { course: yield* courseOf(story), link: (yield* story.view(Page))?.links.get("match") }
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
          Session.online(RaceLogic, { room, seats: 2, props: { course: room } }),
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
    return Effect.scoped(Effect.gen(function*() {
      const story = yield* Story.run(playing(), { actions: [] })
      for (let i = 0; i < 150; i++) {
        yield* story.tick()
        yield* Effect.suspend(() => step)
        yield* Effect.yieldNow
      }
      const race = yield* story.view(Race), link = yield* linkOf(story)
      const confirmed = race?.confirmed?.model as { readonly ticks: number } | undefined
      return {
        link,
        ahead: ((race?.model as typeof confirmed)?.ticks ?? 0) - (confirmed?.ticks ?? 0),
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
