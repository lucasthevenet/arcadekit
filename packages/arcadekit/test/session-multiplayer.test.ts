/**
 * Two peers of a session over the in-memory network: the wire, prediction and rollback.
 *
 * Peer `0` is the authority and a player; peer `1` is a client. Every frame crosses `TestNetwork`, so the client
 * predicts the authority's input for as many ticks as the link is late and corrects itself when the truth arrives.
 */
import { Effect } from "effect"
import { describe, expect, it } from "@effect/vitest"
import { Input } from "arcadekit"
import { TestNetwork } from "arcadekit/testing"
import { RaceGame, Sail } from "./fixtures/harbor/index.ts"
import { present } from "../src/internal/kernel/players.js"
import { many, sessionProtocol, shared } from "./hosting.ts"

const match = "harbor-1"
const members = ["0", "1"]
const wire = sessionProtocol({ game: "Race" })

const race = many(RaceGame, { room: match, seats: 2, props: { laps: 1 } })
const authority = shared(race, { role: "authority", checkpointInterval: 10 })
const client = shared(race)
type Peer = Effect.Success<typeof client>

/** Steer a boat at its next buoy, with a wobble, so that each peer's input really changes every tick. */
function helm(peer: Peer, player: string, at: number): Input.Frame {
  const found = peer.read(race => Effect.gen(function*() {
    const boat = (yield* race.fleet).find(boat => boat.player === player)
    return boat && { boat, buoy: yield* race.next(boat.rounded) }
  }))
  if (!found) return Input.neutral
  const { boat, buoy } = found
  const wanted = Math.atan2(buoy.y - boat.y, buoy.x - boat.x)
  const off = Math.atan2(Math.sin(wanted - boat.heading), Math.cos(wanted - boat.heading))
  const wobble = Math.sin(at / 3 + player.length) / 8
  return {
    actions: { [Sail.Steer.id]: Math.max(-1, Math.min(1, off * 30 + wobble)), [Sail.Throttle.id]: 1 },
    groups: []
  }
}

describe("a session over the wire", () => {
  it("converges with input delay and corrects the client by rollback", () =>
    Effect.runSync(Effect.scoped(Effect.gen(function*() {
      const link = yield* TestNetwork.pair({ latency: 3 })
      const host = yield* authority, guest = yield* client
      const truth = new Map<number, string>()
      let broadcast = 0

      for (let at = 1; at <= 300; at++) {
        // The client sends its own frame for the tick it is about to predict.
        const own = helm(guest, "1", at)
        yield* link.client.send(wire.input(match, at, { "1": own }))
        guest.line.submit(at, "1", own)
        guest.line.advance()
        link.advance()

        // The authority takes what has arrived, runs its own tick, and confirms every tick it has heard in full.
        for (const packet of yield* link.server.drain) {
          const { tick, frames } = wire.receiveInput(match, String(packet))
          for (const [player, frame] of Object.entries(frames)) host.line.submit(tick, player, frame)
        }
        host.line.enroll(at, present(members))
        yield* host.tick({ "0": helm(host, "0", at) })
        truth.set(host.confirmed.tick, host.checkpoint())

        // Every newly confirmed tick goes back as one commit, with the fingerprint the clients check.
        while (broadcast < host.confirmed.tick) {
          broadcast++
          const input = host.line.inputAt(broadcast)!
          const digest = host.line.fingerprint(broadcast)
          yield* link.server.send(wire.commit(match, broadcast, {
            frames: input.frames, players: input.players, ...(digest !== undefined && { hash: digest })
          }))
        }
        link.advance()

        for (const packet of yield* link.client.drain) {
          const commit = wire.receiveCommit(match, String(packet))
          if (commit.players) guest.line.enroll(commit.tick, commit.players)
          for (const [player, frame] of Object.entries(commit.frames)) guest.line.submit(commit.tick, player, frame)
          yield* guest.confirm(commit.tick)
          if (commit.hash !== undefined) guest.line.verify(commit.tick, commit.hash)
        }
      }

      const seen = guest.progress()
      expect(seen.confirmed).toBeGreaterThan(280)
      expect(seen.predicted).toBeGreaterThan(seen.confirmed)
      // The client guessed the authority's steering, so ticks were run again when the truth arrived.
      expect(seen.rollbacks).toBeGreaterThan(0)
      expect(seen.missing).toEqual(["0"])

      // Both peers agree on the newest tick the client has confirmed, byte for byte.
      expect(guest.checkpoint()).toEqual(truth.get(seen.confirmed))
      // The countdown held the boats for 180 ticks, so by now they are sailing.
      expect(guest.confirmed.game.read(race => race.fleet)[1]!.x).not.toBe(10)
    }))))

  it("catches a peer that confirmed a different tick", () =>
    Effect.runSync(Effect.gen(function*() {
      const host = yield* shared(many(RaceGame, { room: match, seats: 1, props: { laps: 1 } }), { role: "authority", checkpointInterval: 1 })
      host.line.enroll(1, present(["0"]))
      yield* host.tick({ "0": Input.neutral })
      const digest = host.line.fingerprint(1)!
      expect(() => host.line.verify(1, digest)).not.toThrow()
      const caught = ((): unknown => {
        try {
          host.line.verify(1, "0000000000000000")
        } catch (error) {
          return error
        }
      })()
      expect(caught).toMatchObject({ _tag: "Desync", tick: 1, actual: digest })
    })))

  it("rejects a packet of the old protocol and of another match", () => {
    const packet = wire.input(match, 1, { "0": Input.neutral })
    expect(JSON.parse(packet).version).toBe(23)
    expect(() => wire.receiveInput("other", packet)).toThrow(/for another match/)
    const old = JSON.stringify({ ...JSON.parse(packet), version: 15 })
    expect(() => wire.receiveInput(match, old)).toThrow(/version/)
    // The tiles of a land that a page has made have names of their own kind, and an input brings few of them.
    const tile = `t:${"a".repeat(22)}`, naming = (made: readonly unknown[]) => () => wire.receiveInput(match, wire.input(match, 1, { "0": Input.neutral }, made as never)).made
    expect(naming([tile])()).toEqual([tile])
    expect(naming(Array(64).fill(tile))()).toHaveLength(64)
    for (const wrong of [Array(65).fill(tile), [tile.slice(2)], [`${tile}a`], [`t:${"a".repeat(21)}!`], [1], [null]]) expect(naming(wrong)).toThrow()
  })

  it("carries what the authority says in the commit of its tick, and nothing where it is silent", () => {
    const told = [{ tag: "Fined", body: { _tag: "Fined", laps: 1 } }], frames = { "0": Input.neutral }
    const read = wire.receiveCommit(match, wire.commit(match, 4, { frames, told }))
    expect(read).toEqual({ tick: 4, frames, told })
    expect(wire.receiveCommit(match, wire.commit(match, 5, { frames, told: [] }))).toEqual({ tick: 5, frames })
  })

  it("has room for what the authority says beside the largest frame of every member", () => {
    const small = sessionProtocol({ game: "Race", maxPlayers: 1 })
    const frames = { "0": { ...Input.neutral, actions: { Pick: ["x".repeat(139_000)] } } }
    const told = [{ tag: "Fined", body: "x".repeat(60_000) }]
    expect(small.receiveCommit(match, small.commit(match, 1, { frames, told }))).toEqual({ tick: 1, frames, told })
  })

  it("refuses a commit that names somebody twice, or more players than fit", () => {
    const small = sessionProtocol({ game: "Race", maxPlayers: 1 })
    for (const ids of [["0", "0"], ["0", "1"]]) {
      expect(() => small.receiveCommit(match, small.commit(match, 1, { frames: {}, players: present(ids) }))).toThrow()
    }
  })

  it("refuses to start a game of another version, and says which", () => {
    const [old, now] = [1, 2].map(rules => sessionProtocol({ game: "Race", rules })) as [typeof wire, typeof wire]
    const packet = old.start(match, { seed: 1, props: {}, checkpoint: "{}", mine: [] })
    expect(old.receiveStart(match, packet)).toMatchObject({ rules: 1 })
    expect(() => now.receiveStart(match, packet)).toThrow("Expected version 2 of Race, not 1")
  })

  it.effect("hands a joining peer the checkpoint and the seed", () => Effect.gen(function*() {
    const host = yield* authority
    const payload = {
      seed: host.confirmed.seed as number, props: { laps: 1 }, checkpoint: host.checkpoint(), mine: [{ seat: 0, player: "1" }]
    }
    const read = wire.receiveStart(match, wire.start(match, payload))
    expect(read).toMatchObject({ ...payload, game: "Race" })
    expect(() => wire.receiveStart("another", wire.start(match, payload))).toThrow(/match/)
    // The client predicts as far as the host lets it, so the host says how far that is.
    const narrow = sessionProtocol({ game: "Race", maxPrediction: 4 })
    expect(wire.receiveStart(match, narrow.start(match, payload))).toMatchObject({ maxPrediction: 4 })
  }))
})

describe("press groups", () => {
  it("carries a press group across the wire", () => {
    const frame: Input.Frame = {
      actions: { "Ui.Confirm": { held: true, pressed: true }, "Sail.Boost": { held: true, pressed: true } },
      groups: [["Ui.Confirm", "Sail.Boost"]]
    }
    const read = wire.receiveInput(match, wire.input(match, 2, { "0": frame }))
    expect(read.frames["0"]!.groups).toEqual([["Ui.Confirm", "Sail.Boost"]])
    expect(read.frames["0"]!.actions).toEqual(frame.actions)
  })
})
