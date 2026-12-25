/** Policies of a session, local or hosted: they run on the authority and answer with `Message.authority`. */
import * as Context from "effect/Context"
import { Deferred, Effect, Layer, Ref, Schema } from "effect"
import { describe, expect, it } from "vitest"
import { Input, Message, Node, Player, Policy, Session } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Replay } from "arcadekit/replay"
import { SessionHost } from "arcadekit/server"
import { Story } from "arcadekit/testing"
import { Transport } from "arcadekit/transport"

class Crossed extends Message.make("Crossed", { lap: Schema.Int }) {}
class Stamp extends Message.authority("Stamp", { note: Schema.String }) {}

/** One crossing on tick 2, so a policy has exactly one confirmed message to answer. */
const onTickTwo = `${2 / 60} seconds` as const

class Harbor extends Node.Service<Harbor>()("Harbor", {
  make: Effect.fnUntraced(function*() {
    const lap = yield* Node.state(0), stamp = yield* Node.state("")
    yield* Node.connect(Node.told(Stamp), ({ note }) => stamp.set(note))
    yield* Node.after(onTickTwo, Effect.andThen(lap.set(1), Node.announce(new Crossed({ lap: 1 }))))
    return { log: Effect.all({ lap: lap.get, stamp: stamp.get }) }
  })
}) {}
const HarborGame = Node.simulation(Harbor, { accepts: [Stamp], emits: [Crossed] })
const HarborView = Browser.node(Harbor, h => h.div.children("harbor"))
const DockView = Browser.game(HarborGame, HarborView)

/** A service the policy needs, so the test also proves the requirement reaches the host that runs the page. */
class Ledger extends Context.Service<Ledger, {
  readonly laps: Ref.Ref<readonly number[]>
  readonly note: (lap: number) => Effect.Effect<string>
}>()("test/Ledger") {}

const ledgerLayer = Layer.effect(Ledger)(Effect.map(Ref.make<readonly number[]>([]), laps => Ledger.of({
  laps,
  note: lap => Effect.as(Ref.update(laps, seen => [...seen, lap]), "stamped")
})))

describe("a policy of a session a page opened", () => {
  it("runs on a confirmed message and submits its result into the simulation", () =>
    Effect.runPromise(Effect.scoped(Effect.provide(
      Effect.gen(function*() {
        const ledger = yield* Ledger
        const record = Policy.onConfirmed(HarborGame, Crossed, ({ message }) =>
          Effect.map(ledger.note(message.lap), note => [new Stamp({ note })]))
        const story = yield* Story.run(DockView, { policies: [record] })

        yield* story.tick(4)
        expect(yield* Ref.get(ledger.laps)).toEqual([1])
        expect(yield* story.look(Harbor, harbor => harbor.log)).toEqual({ lap: 1, stamp: "stamped" })
      }),
      ledgerLayer
    ))))

  it("hears each confirmed message once, however long the page runs", () =>
    Effect.runPromise(Effect.scoped(Effect.provide(
      Effect.gen(function*() {
        const ledger = yield* Ledger
        const record = Policy.onConfirmed(HarborGame, Crossed, ({ message }) =>
          Effect.as(ledger.note(message.lap), []))
        const story = yield* Story.run(DockView, { policies: [record] })

        yield* story.tick(12)
        expect(yield* Ref.get(ledger.laps)).toEqual([1])
      }),
      ledgerLayer
    ))))

  it("never holds up the game, and its answer lands whenever it is ready", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const reply = yield* Deferred.make<string>()
      const slow = Policy.onConfirmed(HarborGame, Crossed, () =>
        Effect.map(Deferred.await(reply), note => [new Stamp({ note })]))
      const story = yield* Story.run(DockView, { policies: [slow] })
      yield* story.tick(8)
      expect(yield* story.look(Harbor, harbor => harbor.log)).toEqual({ lap: 1, stamp: "" })
      yield* Deferred.succeed(reply, "late")
      yield* Effect.yieldNow
      yield* story.tick(2)
      expect(yield* story.look(Harbor, harbor => harbor.log)).toEqual({ lap: 1, stamp: "late" })
    }))))

  it("stops the match when it fails, and when it falls too far behind", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const failing = Policy.onConfirmed(HarborGame, Crossed, () => Effect.fail("no ledger" as const))
      const broken = yield* Story.run(DockView, { policies: [failing] })
      yield* broken.tick(1)
      expect(yield* Effect.flip(broken.tick(1))).toBe("no ledger")
      expect(yield* Effect.flip(broken.tick(1))).toBe("no ledger")

      class Beat extends Message.make("Beat") {}
      class Drum extends Node.Service<Drum>()("Drum", { make: () => Node.process(Node.announce(new Beat())) }) {}
      const DrumGame = Node.simulation(Drum, { emits: [Beat] })
      const stuck = Policy.onConfirmed(DrumGame, Beat, () => Effect.never)
      const session = yield* Session.run(Session.local(DrumGame), { policies: [stuck] })
      const home = yield* Effect.scope
      const beats = Effect.forEach(Array.from({ length: 200 }), () => session.tick({}, home), { discard: true })
      const error = yield* Effect.flip(beats)
      expect(error).toMatchObject({ _tag: "TickFailed", cause: { _tag: "PolicyBusy" } })
      // The tick it refused never ran, so the last commit is whole.
      expect(session.state.tick).toBe(error.tick - 1)
    }))))

  it("is interrupted when the game closes, and outlives the session it heard", () =>
    Effect.runPromise(Effect.gen(function*() {
      const log: string[] = []
      class Sea extends Node.Service<Sea>()("Sea", {
        make: Effect.fnUntraced(function*() {
          yield* Session.add("Match", Session.local(HarborGame))
          yield* Node.after(`${4 / 60} seconds`, Node.free)
        })
      }) {}
      class Pier extends Node.Service<Pier>()("Pier", {
        make: Effect.fnUntraced(function*() {
          const sea = yield* Node.group("Sea", Sea)
          yield* sea.spawn()
        })
      }) {}
      const PierView = Browser.node(Pier, h => h.div.children("pier"))
      const reply = yield* Deferred.make<void>()
      const slow = Policy.onConfirmed(HarborGame, Crossed, () =>
        Deferred.await(reply).pipe(
          Effect.andThen(Effect.sync(() => { log.push("sent") })),
          Effect.andThen(Effect.never),
          Effect.onInterrupt(() => Effect.sync(() => { log.push("interrupted") }))))
      yield* Effect.scoped(Effect.gen(function*() {
        const story = yield* Story.run(PierView, { policies: [slow] })
        yield* story.tick(6)
        expect(yield* story.look(Harbor, harbor => harbor.log)).toBeUndefined()
        yield* Deferred.succeed(reply, undefined)
        yield* Effect.yieldNow
        expect(log).toEqual(["sent"])
      }))
      expect(log).toEqual(["sent", "interrupted"])
    })))

  it("runs on the authority of an online match and on none of its clients", () =>
    Effect.runPromise(Effect.gen(function*() {
      const ran: string[] = []
      const record = (role: "authority" | "client") =>
        Policy.onConfirmed(HarborGame, Crossed, () => Effect.sync(() => {
          ran.push(role)
          return []
        }))
      for (const role of ["authority", "client"] as const) {
        const session = yield* Session.run(Session.online(HarborGame, { room: "sea", seats: 1 }), {
          role, authority: "0", policies: [record(role)]
        })
        for (let at = 1; at <= 4; at++) {
          yield* session.tick({ "0": Input.neutral })
          if (role === "client") yield* session.confirm(at)
        }
        expect(session.confirmed.tick).toBe(4)
      }
      // A client knows who the authority is. Knowing it must not make the client one.
      expect(ran).toEqual(["authority"])
    })))

  it("runs no policy when the page was given none", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const story = yield* Story.run(DockView)
      yield* story.tick(4)
      expect(yield* story.look(Harbor, harbor => harbor.log)).toEqual({ lap: 1, stamp: "" })
    }))))
})

describe("a policy of a hosted match", () => {
  const wire = { match: "sea", signature: "policy/1", maxPlayers: 2 }
  const stamping = Policy.onConfirmed(HarborGame, Crossed, ({ message }) =>
    Effect.succeed([new Stamp({ note: `lap ${message.lap}` })]))

  // A server plays nobody, so it goes by the room's name or by one of its own. A host may also play, or name, a member.
  for (const [who, authority] of [
    ["the room", undefined], ["a name nobody plays", "port"],
    ["a member with a link", "0"], ["a member without one", "1"]
  ] as const) {
    it(`is answered on every machine and in the recording when the authority is ${who}`, () =>
      Effect.runPromise(Effect.scoped(Effect.gen(function*() {
        const host = yield* SessionHost.host(Session.online(HarborGame, { room: "sea", seats: 2 }), {
          ...wire, ...(authority !== undefined && { authority }), policies: [stamping], record: true
        })
        const seat = yield* host.admit({ player: "0" })
        const [mine, theirs] = yield* Transport.pair()
        yield* seat.serve(theirs)
        const client = yield* SessionHost.join(HarborGame, mine, { ...wire, player: "0" })
        // The clock of `SessionHost.pace` hands the match no frames of its own, and neither does this one.
        for (let at = 0; at < 20; at++) {
          yield* client.advance()
          yield* host.advance()
        }
        while (client.session.confirmed.tick < host.session.confirmed.tick) {
          yield* Effect.yieldNow
          yield* client.settle
        }
        expect(host.session.read(harbor => harbor.log)).toEqual({ lap: 1, stamp: "lap 1" })
        expect(client.session.checkpoint()).toBe(host.session.checkpoint())

        const tape = yield* Replay.decode(Replay.encode(host.session.recording()!))
        const again = yield* Replay.run(HarborGame, tape)
        expect(again.checkpoint).toBe(host.session.checkpoint())
        // It was said once, and a tick in which the authority says nothing holds the frames of the members alone.
        const said = tape.ticks.flatMap(({ frames }) => Object.values(frames).flatMap(frame => frame.messages))
        expect(said).toHaveLength(1)
        expect(new Set(tape.ticks.map(({ frames }) => Object.keys(frames).length))).toEqual(
          new Set(authority === "0" || authority === "1" ? [2] : [2, 3]))
      }))))
  }

  it("is answered in a match nobody has joined yet", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const host = yield* SessionHost.host(Session.online(HarborGame, { room: "sea", seats: 0 }), {
        ...wire, policies: [stamping]
      })
      yield* Effect.repeat(host.advance(), { times: 5 })
      expect(host.session.confirmed.roster).toEqual([])
      expect(host.session.read(harbor => harbor.log)).toEqual({ lap: 1, stamp: "lap 1" })
    }))))

  it("tells every node that listens, whoever the authority is", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      class Passed extends Message.make("Passed", { boat: Player.Id }) {}
      class Named extends Message.authority("Named", { boat: Player.Id, name: Schema.String }) {}
      class Boat extends Node.Service<Boat>()("Boat", {
        make: Effect.fnUntraced(function*({ player }: { readonly player: Player.Id }) {
          const name = yield* Node.state("")
          yield* Node.connect(Node.told(Named), told => told.boat === player ? name.set(told.name) : Effect.void)
          yield* Node.after(onTickTwo, Node.announce(new Passed({ boat: player })))
          return { name: name.get }
        })
      }) {}
      class Fleet extends Node.Service<Fleet>()("Fleet", {
        make: Effect.fnUntraced(function*() {
          const boats = yield* Node.group("Boats", Boat)
          yield* Node.connect(Node.joined, player => boats.spawn({ player }))
          return { names: Effect.flatMap(boats.all, Effect.forEach(boat => boat.name)) }
        })
      }) {}
      const FleetGame = Node.simulation(Fleet, { accepts: [Named], emits: [Passed] })
      const naming = Policy.onConfirmed(FleetGame, Passed, ({ message: { boat } }) =>
        Effect.succeed([new Named({ boat, name: `boat ${boat}` })]))
      const both = ["boat 0", "boat 1"]

      const host = yield* SessionHost.host(Session.online(FleetGame, { room: "sea", seats: 2 }), {
        ...wire, policies: [naming]
      })
      yield* Effect.repeat(host.advance(), { times: 9 })
      expect(host.session.read(fleet => fleet.names)).toEqual(both)

      for (const authority of ["0", "nobody"]) {
        const local = yield* Session.run(Session.local(FleetGame, { seats: 2 }), { authority, policies: [naming] })
        yield* Effect.repeat(local.tick(), { times: 5 })
        expect(local.read(fleet => fleet.names)).toEqual(both)
      }
    }))))
})
