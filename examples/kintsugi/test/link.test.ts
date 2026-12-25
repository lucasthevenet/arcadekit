import { expect, it } from "@effect/vitest"
import { Effect } from "effect"
import { Session } from "arcadekit"
import { SessionHost } from "arcadekit/server"
import { Bit } from "../src/fight/controls.ts"
import { Duel, DuelLogic } from "../src/fight/duel.ts"
import { linkProps } from "../src/net/match.ts"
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
        match: room, signature: joined.signature!, player: joined.member, dt: 1 / 60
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
