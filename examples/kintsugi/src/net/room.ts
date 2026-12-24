import { Clock, Effect, Layer } from "effect"
import { Input, Session, Tick } from "arcadekit"
import { SessionHost } from "arcadekit/server"
import { Bit, Duelist, type Pad } from "../fight/controls.ts"
import { Duel, DuelLogic } from "../fight/duel.ts"
import type { DuelProps, DuelState, Look } from "../fight/model.ts"
import { cable, type Weather } from "./link.ts"

/** What both ends must agree on. Change the signature with the rules. */
const wire = { signature: "kintsugi/1", dt: 1 / 60 }

/** The match a room name asks for. A transport is told nothing else, so the name carries the fighters. */
export const roomOf = (attempt: number, looks: readonly [Look, Look]) => `lab-${attempt}-${looks[0]}${looks[1]}`
export const linkProps = (looks: readonly [Look, Look]): DuelProps => ({ looks, cpu: [null, null], training: false, quick: true })
const looksOf = (room: string) => [room.at(-2) === "1" ? 1 : 0, room.at(-1) === "0" ? 0 : 1] as const

/** Plays the far end: reads what its own machine predicts and says what its hands hold. */
export type Opponent = (duel: DuelState) => Pad

const buttons = [
  [Bit.Up, Duelist.Up], [Bit.Down, Duelist.Down], [Bit.Light, Duelist.Light], [Bit.Heavy, Duelist.Heavy],
  [Bit.Special, Duelist.Special], [Bit.Mend, Duelist.Mend], [Bit.Grab, Duelist.Grab], [Bit.Art, Duelist.Art],
  [Bit.Dash, Duelist.Dash]
] as const
/** The frame a gamepad would have produced for these hands. */
export function frame(now: Pad, before: Pad): Input.Frame {
  const actions: Record<string, Input.Frame["actions"][string]> = {
    [Duelist.Move.id]: Number((now & Bit.Right) !== 0) - Number((now & Bit.Left) !== 0)
  }
  for (const [bit, action] of buttons) {
    if ((now & bit) !== 0) actions[action.id] = { held: true, pressed: (before & bit) === 0 }
  }
  return { actions, groups: [], messages: [] }
}

/** Run something sixty times a second, however coarse the timers of the page are. */
const beat = <E, R>(tick: Effect.Effect<unknown, E, R>) =>
  Effect.gen(function* () {
    const driver = Tick.driver(Tick.fixed(60))
    const start = yield* Clock.currentTimeMillis
    driver.advance(0)
    while (true) {
      yield* Effect.sleep(4)
      const { steps } = driver.advance((yield* Clock.currentTimeMillis) - start)
      for (let i = 0; i < steps; i++) yield* tick
    }
  })

/** The far end is a machine of its own: it keeps its own copy of the duel, predicts and rolls back as this one does. */
const visitor = Effect.fn(function* (host: SessionHost.Host, room: string, weather: Weather, opponent: Opponent) {
  const seat = yield* host.admit()
  const link = yield* cable(weather)
  yield* seat.serve(link.server)
  const client = yield* SessionHost.join(DuelLogic, link.client, { ...wire, match: room, player: seat.player })
  let before: Pad = 0
  yield* beat(Effect.suspend(() => {
    const duel = client.session.model(Duel)
    const now = duel ? opponent(duel) : 0
    const hands = frame(now, before)
    before = now
    return client.advance(hands)
  }))
})

/**
 * A room service inside the page: an authority, this player and a remote one, each behind a slow link. Swap this layer
 * for one that opens a WebSocket and nothing else in the game changes.
 */
export const rooms = (weather: Weather, opponent: () => Opponent) =>
  Layer.succeed(Session.Transport, Session.Transport.of({
    join: room => Effect.gen(function* () {
      const host = yield* SessionHost.host(
        Session.online(DuelLogic, { room, seats: 2, props: linkProps(looksOf(room)) }), { ...wire, match: room }
      )
      const seat = yield* host.admit()
      const link = yield* cable(weather)
      yield* seat.serve(link.server)
      yield* Effect.forkScoped(Effect.ignore(visitor(host, room, weather, opponent())))
      yield* Effect.forkScoped(Effect.ignore(SessionHost.pace(host)))
      return { connection: link.client, member: seat.player, signature: wire.signature }
    }).pipe(Effect.orDie)
  }))
