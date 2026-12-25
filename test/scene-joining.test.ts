/**
 * What a tree asks its room for and what it makes of the answer: which room it is in as its child names another one.
 *
 * `scene-link.test.ts` covers one room and its link. Here every room has a match of its own.
 */
import { Deferred, Effect, Layer, Schema } from "effect"
import { describe, expect, it } from "vitest"
import { Input, Message, Scene, Session } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Replica } from "arcadekit/replication"
import { SessionHost } from "arcadekit/server"
import { Story } from "arcadekit/testing"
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
