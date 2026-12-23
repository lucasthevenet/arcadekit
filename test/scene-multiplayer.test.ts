/**
 * Two peers of a kernel session over the in-memory network: wire version 8, prediction and rollback.
 *
 * Peer `0` is the authority and a player; peer `1` is a client. Every frame crosses `TestNetwork`, so the client
 * predicts the authority's input for as many ticks as the link is late and corrects itself when the truth arrives.
 */
import { Effect } from "effect"
import { describe, expect, it } from "@effect/vitest"
import { Input, Session } from "arcadekit"
import { SessionHost } from "arcadekit/server"
import { TestNetwork } from "arcadekit/testing"
import { Boat, Course, RaceLogic, Sail } from "../examples/harbor/index.ts"

const match = "harbor-1"
const members = ["0", "1"]
const wire = SessionHost.sessionProtocol({ scene: "Race", signature: "harbor/1" })

type Commit = Session.Running["state"]

/** Steer a boat at its next buoy, with a wobble, so that each peer's input really changes every tick. */
function helm(state: Commit, player: string, at: number): Input.Frame {
  const node = (suffix: string) => state.nodes.find(at => at.path.endsWith(suffix))?.model
  const boat = node(`${Boat.name}:${player}`) as { x: number; y: number; heading: number; rounded: number } | undefined
  const course = node(Course.name) as { buoys: readonly { x: number; y: number }[] } | undefined
  if (!boat || !course) return Input.neutral
  const buoy = course.buoys[boat.rounded % course.buoys.length]!
  const wanted = Math.atan2(buoy.y - boat.y, buoy.x - boat.x)
  const off = Math.atan2(Math.sin(wanted - boat.heading), Math.cos(wanted - boat.heading))
  const wobble = Math.sin(at / 3 + player.length) / 8
  return {
    actions: { [Sail.steer.id]: Math.max(-1, Math.min(1, off * 30 + wobble)), [Sail.throttle.id]: 1 },
    groups: [],
    messages: []
  }
}

describe("a kernel session over the wire", () => {
  it("converges with input delay and corrects the client by rollback", () =>
    Effect.runSync(Effect.scoped(Effect.gen(function*() {
      const link = yield* TestNetwork.pair({ latency: 3 })
      const plan = { room: match, seats: 2, props: { laps: 1 } }
      const host = yield* Session.run(Session.online(RaceLogic, plan), {
        role: "authority", authority: "0", checkpointInterval: 10
      })
      const guest = yield* Session.run(Session.online(RaceLogic, plan), { role: "client", authority: "0" })
      const truth = new Map<number, Commit>()
      let broadcast = 0

      for (let at = 1; at <= 300; at++) {
        // The client sends its own frame for the tick it is about to predict.
        const own = helm(guest.state, "1", at)
        yield* link.client.send(wire.input(match, "1", at, own))
        guest.line.submit(at, "1", own)
        guest.line.advance()
        link.advance()

        // The authority takes what has arrived, runs its own tick, and confirms every tick it has heard in full.
        for (const packet of yield* link.server.drain) {
          const { tick, player, frame } = wire.receiveInput(match, packet)
          host.line.submit(tick, player, frame)
        }
        host.line.enroll(at, members)
        yield* host.tick({ "0": helm(host.state, "0", at) })
        truth.set(host.confirmed.tick, host.confirmed)

        // Every newly confirmed tick goes back as one commit, with the fingerprint the clients check.
        while (broadcast < host.confirmed.tick) {
          broadcast++
          const input = host.line.inputAt(broadcast)!
          const digest = host.line.fingerprint(broadcast)
          yield* link.server.send(wire.commit(match, broadcast, {
            frames: input.frames, roster: input.roster, ...(digest !== undefined && { hash: digest })
          }))
        }
        link.advance()

        for (const packet of yield* link.client.drain) {
          const commit = wire.receiveCommit(match, packet)
          if (commit.roster) guest.line.enroll(commit.tick, commit.roster)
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
      expect(guest.progress().missing).toEqual(["0"])

      // Both peers agree on the newest tick the client has confirmed, byte for byte.
      expect(guest.confirmed).toEqual(truth.get(seen.confirmed))
      // The countdown held the boats for 180 ticks, so by now they are sailing.
      const boat = guest.confirmed.nodes.find(node => node.path === `Race/${Boat.name}:1`)!
      expect((boat.model as { x: number }).x).not.toBe(10)
    }))))

  it("catches a peer that confirmed a different tick", () =>
    Effect.runSync(Effect.gen(function*() {
      const plan = { room: match, seats: 1, props: { laps: 1 } }
      const host = yield* Session.run(Session.online(RaceLogic, plan), {
        role: "authority", authority: "0", checkpointInterval: 1
      })
      host.line.enroll(1, ["0"])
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
    const packet = wire.input(match, "0", 1, Input.neutral)
    expect(JSON.parse(packet).version).toBe(8)
    expect(() => wire.receiveInput("other", packet)).toThrow(/Wrong protocol or match/)
    const old = JSON.stringify({ ...JSON.parse(packet), version: 7 })
    expect(() => wire.receiveInput(match, old)).toThrow()
  })

  it("carries a player message in the frame it belongs to", () => {
    const frame: Input.Frame = {
      actions: {}, groups: [], messages: [{ to: "Race/Boat:0", tag: "TapBoost", body: { _tag: "TapBoost" } }]
    }
    const read = wire.receiveInput(match, wire.input(match, "0", 4, frame))
    expect(read.frame.messages).toEqual(frame.messages)
    expect(read.tick).toBe(4)
  })

  it.effect("hands a joining peer the checkpoint, the seed and the roster", () => Effect.gen(function*() {
    const host = yield* Session.run(Session.online(RaceLogic, { room: match, seats: 2, props: { laps: 1 } }), {
      role: "authority", authority: "0"
    })
    const payload = {
      seed: host.confirmed.seed, props: { laps: 1 }, checkpoint: host.checkpoint(),
      roster: host.confirmed.roster, authority: "0", player: "1"
    }
    const read = wire.receiveStart(match, wire.start(match, payload), "1")
    expect(read).toMatchObject({ scene: "Race", seed: 1, roster: ["0", "1"], authority: "0", player: "1" })
    expect(() => wire.receiveStart("another", wire.start(match, payload), "1")).toThrow(/match/)
    expect(() => wire.receiveStart(match, wire.start(match, payload), "0")).toThrow(/Incompatible session, match or player/)
    // Two prediction windows are the one setting a host and a client can disagree on by accident, so it is named.
    const narrow = SessionHost.sessionProtocol({ scene: "Race", signature: "harbor/1", maxPrediction: 4 })
    expect(() => narrow.receiveStart(match, wire.start(match, payload), "1")).toThrow(/Expected maxPrediction 4, not/)
  }))
})

describe("press groups", () => {
  it("carries a press group across the wire", () => {
    const frame: Input.Frame = {
      actions: { "ui.confirm": { held: true, pressed: true }, "sail.boost": { held: true, pressed: true } },
      groups: [["ui.confirm", "sail.boost"]],
      messages: []
    }
    const read = wire.receiveInput(match, wire.input(match, "0", 2, frame))
    expect(read.frame.groups).toEqual([["ui.confirm", "sail.boost"]])
    expect(read.frame.actions).toEqual(frame.actions)
  })
})
