import { expect, it } from "@effect/vitest"
import { Effect } from "effect"
import { Input, Session } from "arcadekit"
import { SessionHost } from "arcadekit/server"
import { TestNetwork } from "arcadekit/testing"
import { Duelist } from "../src/fight/controls.ts"
import { Duel, DuelLogic } from "../src/fight/duel.ts"
import { phaseTicks } from "../src/fight/model.ts"
import { plain } from "./dojo.ts"

const wire = { signature: "kintsugi/test", dt: 1 / 60, match: "bout" }

type Hands = Partial<Record<keyof typeof Duelist, number | true>>
/** What a device would report for these hands, after having held `before`. */
const frame = (now: Hands, before: Hands): Input.Frame => ({
  actions: Object.fromEntries(Object.entries(now).map(([name, value]) => [
    Duelist[name as keyof typeof Duelist].id,
    value === true ? { held: true, pressed: before[name as keyof typeof Duelist] !== true } : value
  ])),
  groups: [], messages: []
})

/** Both walk in and trade: one mashes a chain with launchers and waves, the other blocks, throws and jumps. */
const first = (t: number): Hands => ({
  Move: t < 45 ? 1 : t % 90 < 30 ? 1 : 0,
  ...(t % 9 < 3 && { Light: true }), ...(t % 47 < 3 && { Heavy: true }),
  ...(t % 140 > 130 && { Special: true }), ...(t % 50 > 38 && { Down: true })
})
const second = (t: number): Hands => ({
  Move: t < 30 ? -1 : t % 80 < 40 ? 1 : -1,
  ...(t % 61 < 3 && { Grab: true }), ...(t % 97 < 4 && { Up: true }), ...(t % 33 < 2 && { Heavy: true }),
  ...(t % 120 > 100 && { Down: true }), ...(t % 77 < 5 && { Mend: true })
})

it.effect("two players far apart end on the same fight", () => Effect.gen(function*() {
  const host = yield* SessionHost.host(Session.online(DuelLogic, { room: "bout", seats: 2, props: plain }), wire)
  const join = Effect.fn(function*(latency: number) {
    const seat = yield* host.admit()
    const link = yield* TestNetwork.pair({ latency })
    yield* seat.serve(link.server)
    link.advance(latency)
    const client = yield* SessionHost.join(DuelLogic, link.client, { ...wire, player: seat.player })
    return { client, link }
  })
  const near = yield* join(1)
  const far = yield* join(5)
  let [a, b]: [Hands, Hands] = [{}, {}]
  const length = phaseTicks.ready + 900
  for (let tick = 0; tick < length + 60; tick++) {
    const t = tick - phaseTicks.ready
    const [c, d] = t >= 0 && tick < length ? [first(t), second(t)] : [{}, {}]
    yield* near.client.advance(frame(c, a))
    yield* far.client.advance(frame(d, b))
    a = c
    b = d
    near.link.advance()
    far.link.advance()
    yield* Effect.yieldNow
    yield* host.advance()
    near.link.advance()
    far.link.advance()
    yield* Effect.yieldNow
  }
  const confirmed = [near, far].map(({ client }) => client.session.confirmed)
  const ticks = Math.min(...confirmed.map(state => state.tick))
  for (const { client } of [near, far]) expect(client.session.progress().rollbacks).toBeGreaterThan(20)
  expect(ticks).toBeGreaterThan(length)
  // Nobody touched the controls at the end, so what each machine predicts is what the authority says.
  const truth = Session.at(host.session.confirmed).model(Duel)!
  const calm = ({ fighters: [p, q], round, winner }: typeof truth) => ({
    round, winner, health: [p.health, q.health], x: [p.x, q.x], gold: [p.gold, q.gold],
    wounds: [p.wounds, q.wounds], turns: [p.turn, q.turn]
  })
  for (const { client } of [near, far]) expect(calm(client.session.model(Duel)!)).toEqual(calm(truth))
  expect(truth.fighters[0].health + truth.fighters[1].health).toBeLessThan(1900)
}), 60_000)
