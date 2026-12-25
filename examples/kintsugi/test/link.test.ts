import { expect, it } from "@effect/vitest"
import { Effect } from "effect"
import { Session } from "arcadekit"
import { SessionHost } from "arcadekit/server"
import { Bit } from "../src/fight/controls.ts"
import { Duel, DuelLogic } from "../src/fight/duel.ts"
import { linkProps, longestDelay } from "../src/net/match.ts"
import { frame, rooms } from "../src/net/room.ts"

it.live("two machines fight one duel over a slow link and correct themselves", () =>
  Effect.gen(function* () {
    const room = "lab-1"
    const weather = { delay: 45, jitter: 15, felt: 0 }
    // The far end changes its mind often, so guesses about it are wrong now and then.
    const opponent = () => (duel: { readonly tick: number }) => duel.tick % 24 < 12 ? Bit.Left : Bit.Right
    const program = Effect.gen(function* () {
      const transport = yield* Session.Transport
      const joined = yield* transport.join(room, { seats: 1, scene: Duel.name, props: linkProps([1, 0]) })
      const client = yield* SessionHost.join(DuelLogic, joined.connection, {
        match: room, signature: joined.signature!, player: joined.member, dt: 1 / 60,
        maxPrediction: joined.maxPrediction!
      })
      expect(client.session.model(Duel)?.fighters.map(f => f.look)).toEqual([1, 0])
      for (let i = 0; i < 260; i++) {
        const hands = i % 40 < 20 ? Bit.Right : Bit.Left
        yield* client.advance(frame(hands, 0))
        yield* Effect.sleep(1000 / 60)
      }
      return { ...client.session.progress(), duel: Session.at(client.session.confirmed).model(Duel)! }
    })
    const { confirmed, predicted, rollbacks, duel } = yield* Effect.scoped(Effect.provide(program, rooms(weather, opponent)))
    expect(weather.felt).toBeGreaterThan(44)
    expect(confirmed).toBeGreaterThan(200)
    expect(predicted).toBeGreaterThan(confirmed)
    expect(rollbacks).toBeGreaterThan(0)
    expect(duel.tick).toBeGreaterThan(200)
  }), 15_000)

it.live("a player's own hands count even at the longest delay", () =>
  Effect.gen(function* () {
    // The far end never moves, so the only thing left to guess wrong is this player's own frame that came too late.
    const program = Effect.gen(function* () {
      const transport = yield* Session.Transport
      const joined = yield* transport.join("lab-2", { seats: 1, scene: Duel.name, props: linkProps([0, 1]) })
      const client = yield* SessionHost.join(DuelLogic, joined.connection, {
        match: "lab-2", signature: joined.signature!, player: joined.member, dt: 1 / 60,
        maxPrediction: joined.maxPrediction!
      })
      let before = 0
      for (let i = 0; i < 360; i++) {
        // The first two seconds are for finding out how far away the referee is.
        if (i === 120) before = client.session.progress().rollbacks
        yield* client.advance(frame(i % 40 < 20 ? Bit.Right : Bit.Left, 0))
        yield* Effect.sleep(1000 / 60)
      }
      const { confirmed, rollbacks } = client.session.progress()
      return { confirmed, late: rollbacks - before }
    })
    const weather = { delay: longestDelay * 1000 / 60, jitter: 6, felt: 0 }
    const { confirmed, late } = yield* Effect.scoped(Effect.provide(program, rooms(weather, () => () => 0)))
    expect(confirmed).toBeGreaterThan(280)
    // A machine that stalls for a moment may miss one. With a window that is too short, a hundred are late.
    expect(late).toBeLessThan(5)
  }), 15_000)
