/**
 * The seats a room hands out over a kernel session: who may take one, what the roster does when one is admitted or
 * released, and a peer that reconnects to the member it held.
 */
import { Effect, Layer, Schema } from "effect"
import { describe, expect, it } from "vitest"
import { Actions, Player, Scene, Session } from "arcadekit"
import { Screen } from "arcadekit/browser"
import { SessionHost } from "arcadekit/server"
import { Story } from "arcadekit/testing"
import { Transport } from "arcadekit/transport"

const Pad = Actions.actions("seats", { go: Actions.button([Actions.key("KeyG")]) })

const Runner = Scene.simulation({
  name: "Runner",
  key: Player.Id,
  model: Schema.Struct({ steps: Schema.Int }),
  input: { go: Pad.go },
  shares: ({ model }) => model.steps
})
const RunnerLogic = Runner.logic({
  init: () => ({ steps: 0 }),
  step: $ => ($.input.go ? $.evolve({ steps: n => n + 1 }) : $)
})

const Field = Scene.simulation({ name: "Field", model: Schema.Struct({ ticks: Schema.Int }) })
const FieldLogic = Field.logic({
  children: ({ players }) => ({ runners: players.map(key => Scene.child(RunnerLogic, { key })) }),
  init: () => ({ ticks: 0 }),
  step: $ => $.evolve({ ticks: n => n + 1 })
})

const open = (seats: number, maxPlayers?: number) =>
  SessionHost.host(Session.online(FieldLogic, { room: "field", seats }), {
    match: "field", signature: "seats/1", authority: "0",
    ...(maxPlayers !== undefined && { maxPlayers })
  })

/** Members of the simulation's own tree, which is what a peer's own copy would show. */
const runners = (host: SessionHost.Host) =>
  host.session.state.nodes.flatMap(node => (node.path.includes("Runner:") ? [node.path.split(":")[1]!] : []))

const FieldView = Screen.scene(FieldLogic).make({
  view: h => h.p.attrs({ id: "seats" }).children(h.seats.map(({ seat, player }) => seat + ":" + player).join(","))
})
const Lobby = Scene.local({ name: "Lobby" })
const LobbyLogic = Lobby.logic({
  uses: [Scene.optional(Field)],
  children: () => ({ field: Session.online(FieldLogic, { room: "field", seats: 2 }) })
})
const LobbyView = Screen.scene(LobbyLogic).make({ view: h => h.div(h.children.field(FieldView)) })

/** A room that gives this machine one member of a two-member match and hosts the other end itself. */
const room = (member: string) =>
  Layer.succeed(Session.Transport)(Session.Transport.of({
    join: () =>
      Effect.gen(function*() {
        const [here, there] = yield* Transport.pair()
        const host = yield* open(2)
        yield* host.serve(member, there)
        return { connection: here, member, signature: "seats/1" }
      })
  }))

describe("seats of a kernel session", () => {
  it("hands out each member of the match once and refuses a held one", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const host = yield* open(2)
      const first = yield* host.admit()
      const second = yield* host.admit()
      expect([first.player, second.player]).toEqual(["0", "1"])
      expect(host.members.map(member => member.held)).toEqual([true, true])
      // Every member of the match is held and the room has no space for another.
      expect(yield* Effect.flip(host.admit())).toMatchObject({ reason: "full" })
      expect(yield* Effect.flip(host.admit({ player: "1" }))).toMatchObject({ reason: "occupied" })
    }))))

  it("gives a released member of the match back without changing the roster", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const host = yield* open(2)
      yield* Effect.scoped(Effect.gen(function*() {
        const seat = yield* host.admit({ player: "1" })
        expect(seat.player).toBe("1")
      }))
      yield* Effect.orDie(host.advance())
      // A member of the match stays in its roster whoever holds it: its paddle keeps playing.
      expect(host.members.map(member => member.player)).toEqual(["0", "1"])
      expect(runners(host)).toEqual(["0", "1"])
      expect((yield* host.admit()).player).toBe("0")
      expect((yield* host.admit()).player).toBe("1")
    }))))

  it("admits a member beyond the match and takes it out again when its seat closes", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const host = yield* open(1, 4)
      yield* Effect.orDie(host.advance())
      expect(runners(host)).toEqual(["0"])
      yield* Effect.scoped(Effect.gen(function*() {
        const seat = yield* host.admit()
        expect(seat.player).toBe("0")
        const late = yield* host.admit()
        expect(late.player).toBe("1")
        yield* Effect.orDie(host.advance())
        expect(host.members.map(member => member.player)).toEqual(["0", "1"])
        expect(runners(host)).toEqual(["0", "1"])
      }))
      // Both seats closed, so the member the room created leaves and the match's own stays.
      yield* Effect.orDie(host.advance())
      expect(host.members.map(member => member.player)).toEqual(["0"])
      expect(runners(host)).toEqual(["0"])
    }))))

  it("opens a match before anyone has come and lets a spectator in", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const host = yield* open(0, 2)
      const [here, there] = yield* Transport.pair()
      yield* host.serve(null, there)
      const watching = yield* SessionHost.join(FieldLogic, here, {
        match: "field", signature: "seats/1", player: null, maxPlayers: 2
      })
      for (let i = 0; i < 3; i++) yield* Effect.orDie(host.advance())
      expect(host.session.confirmed.tick).toBe(3)
      expect(runners(host)).toEqual([])
      expect((yield* host.admit()).player).toBe("0")
      yield* Effect.orDie(host.advance())
      expect(runners(host)).toEqual(["0"])
      yield* Effect.yieldNow
      yield* Effect.orDie(watching.settle)
      expect(watching.session.confirmed.roster).toEqual(["0"])
    }))))

  it("gives the next holder of a member nothing the last one left behind", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const host = yield* open(1, 2)
      const holding = {
        ...Actions.neutral, actions: { [Pad.go.id]: { held: true, pressed: false } }
      }
      yield* Effect.scoped(Effect.gen(function*() {
        const seat = yield* host.admit({ player: "1" })
        const [here, there] = yield* Transport.pair()
        yield* seat.serve(there)
        yield* Effect.orDie(host.advance({ "0": Actions.neutral }))
        for (let tick = 2; tick < 12; tick++) yield* here.send(host.wire.input("field", "1", tick, holding))
        while (host.peers[0]!.received < 10) yield* Effect.yieldNow
        yield* Effect.orDie(host.advance({ "0": Actions.neutral }))
      }))
      // Taken again before the match ran another tick, by somebody who has sent nothing yet.
      const seat = yield* host.admit({ player: "1" })
      const [, there] = yield* Transport.pair()
      yield* seat.serve(there)
      const last = host.session.state.nodes.find(node => node.path.includes("Runner:1"))!
      expect(last.model).toEqual({ steps: 1 })
      for (let i = 0; i < 9; i++) yield* Effect.orDie(host.advance({ "0": Actions.neutral }))
      const mine = host.session.state.nodes.find(node => node.path.includes("Runner:1"))!
      expect(mine.mounted).toBeGreaterThan(last.mounted)
      expect(mine.model).toEqual({ steps: 0 })
    }))))

  it("refuses a seat the match's own rules close the door on", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const host = yield* open(1, 4)
      yield* Effect.orDie(host.advance())
      const shut = host.admit({ when: state => (state.nodes[0]?.model as { ticks: number }).ticks < 1 })
      expect(yield* Effect.flip(shut)).toMatchObject({ reason: "denied" })
    }))))

  it("keeps a member for the seat that holds it, so a dropped peer reconnects to the same one", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const host = yield* open(2)
      const seat = yield* host.admit({ player: "1" })
      yield* Effect.scoped(Effect.gen(function*() {
        const [, there] = yield* Transport.pair()
        yield* seat.serve(there)
        yield* Effect.orDie(host.advance())
        expect(host.members).toContainEqual({ player: "1", present: true, held: true })
      }))
      // The link is gone and the seat is not: nobody else may take the member, and it plays neutral meanwhile.
      yield* Effect.orDie(host.advance())
      expect(host.members).toContainEqual({ player: "1", present: false, held: true })
      expect(yield* Effect.flip(host.admit({ player: "1" }))).toMatchObject({ reason: "occupied" })
      const [, again] = yield* Transport.pair()
      yield* seat.serve(again)
      yield* Effect.orDie(host.advance())
      expect(host.members).toContainEqual({ player: "1", present: true, held: true })
    }))))

  it("goes on while a member is held by a seat whose link has gone", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const host = yield* open(2)
      const seat = yield* host.admit({ player: "0" })
      const [, there] = yield* Transport.pair()
      yield* seat.serve(there)
      const other = yield* host.admit({ player: "1" })
      yield* Effect.scoped(Effect.gen(function*() {
        const [, link] = yield* Transport.pair()
        yield* other.serve(link)
        yield* Effect.orDie(host.advance({ "0": Actions.neutral }))
      }))
      // The second link is gone and its member still holds a seat, so the host plays it neutral and the match runs on.
      const was = host.session.confirmed.tick
      for (let i = 0; i < 10; i++) yield* Effect.orDie(host.advance({ "0": Actions.neutral }))
      expect(host.session.confirmed.tick).toBeGreaterThan(was)
      expect(host.members).toContainEqual({ player: "1", present: false, held: true })
    }))))

  it("shows a view inside the match the one station this machine plays", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const story = yield* Story.run(LobbyView, { actions: [Pad], seats: 1 })
      yield* story.tick()
      yield* Effect.sleep("30 millis")
      yield* story.tick()
      // The roster holds two members; this machine plays one of them, and only that station is its own.
      expect((yield* story.model(Field))).toBeDefined()
      expect((yield* story.view(Field))?.seats).toEqual([{ seat: 0, player: "1" }])
    })).pipe(Effect.provide(room("1")))))
})
