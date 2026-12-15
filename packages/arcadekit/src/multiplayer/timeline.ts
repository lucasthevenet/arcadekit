import type * as Input from "../Input.js"
import type * as Scene from "../Scene.js"
import { TickFailed } from "../internal/errors.js"
import { sync } from "../internal/simulation.js"
import { measured, type Probe } from "../internal/trace.js"
import { hash } from "../replay/Snapshot.js"
import type { Definition, Sample } from "./definition.js"
import { Conflict, Desync, NothingToConfirm, WindowExceeded } from "./errors.js"
import { type Authority, type Choice, type protocol, same } from "./wire.js"

export interface Rollback {
  /** Inclusive range of ticks that were simulated again. */
  readonly from: number
  readonly through: number
}

export interface State<D extends Scene.Spec, P extends string> {
  readonly predicted: Scene.State<D>
  readonly confirmed: Scene.State<D>
  readonly missing: readonly P[]
  readonly rollbacks: number
  readonly lastRollback: Rollback | undefined
}

export interface Prediction<D extends Scene.Spec, P extends string> {
  readonly frame: Scene.Frame<D>
  readonly missing: readonly P[]
}

export interface Update {
  readonly _tag: "Applied" | "Buffered" | "Duplicate" | "Stale"
  readonly confirmed: number
  readonly predicted: number
  readonly rollback: Rollback | undefined
}

/** The committed point plus a bounded, replaceable suffix. All edits stage their work before publishing. */
export function timeline<D extends Scene.Spec, P extends string, L extends Input.Layout, C, E, R>(
  rules: Definition<D, P, L, C, E, R>, wire: ReturnType<typeof protocol<D, P, L, C, E, R>>,
  initial: Scene.State<D>, previous: readonly Choice<L, C>[], limit: number, probe: () => Probe | undefined
) {
  type Point = { readonly state: Scene.State<D>; readonly choices: readonly Choice<L, C>[] }
  type Received = ReadonlyMap<P, Choice<L, C>>
  type Step = Point & Prediction<D, P> & { readonly received: Received }
  let base: Point = { state: initial, choices: previous }
  let pending: Step[] = []
  let rollbacks = 0
  let lastRollback: Rollback | undefined
  const { game: { scene }, players: order } = rules
  const tip = () => pending.at(-1) ?? base
  const next = () => tip().state.tick + 1
  function check(tick: number) {
    const confirmed = base.state.tick
    if (!Number.isSafeInteger(tick) || tick - confirmed > limit) {
      throw new WindowExceeded({ tick, confirmed, maxPrediction: limit })
    }
  }

  function simulate(before: Point, received: Received, authoritative?: readonly Choice<L, C>[]): Step {
    const tick = before.state.tick + 1
    try {
      const missing: P[] = []
      const choices = authoritative ?? order.map((player, i) => {
        const actual = received.get(player)
        if (actual) return actual
        missing.push(player)
        const previous = before.choices[i]!
        if (!rules.predict && previous.value.commands.length === 0) return previous
        return wire.predict(player, tick, previous.value.input)
      })
      const players = Object.freeze(Object.fromEntries(order.map((id, i) => [id, choices[i]!.value]))) as
        Readonly<Record<P, Sample<L, C>>>
      const batch = rules.batch({ tick, state: before.state, order, players })
      sync(batch)
      const meter = probe()
      const frame = meter ? measured(meter, scene.step, before.state, batch) : scene.step(before.state, batch)
      return { state: frame.state, frame, received, choices, missing: Object.freeze(missing) }
    } catch (cause) {
      throw new TickFailed({ tick, cause })
    }
  }

  function append(received: Received): Prediction<D, P> {
    check(next())
    const result = simulate(tip(), received)
    pending.push(result)
    return Object.freeze({ frame: result.frame, missing: result.missing })
  }

  function update(_tag: Update["_tag"], rollback?: Rollback): Update {
    if (rollback) {
      rollbacks++
      lastRollback = Object.freeze(rollback)
    }
    return Object.freeze({ _tag, confirmed: base.state.tick, predicted: tip().state.tick, rollback })
  }

  /** Correct a host prediction. A matching input still pins that player against earlier corrections. */
  function correct(tick: number, player: P, choice: Choice<L, C>) {
    const index = tick - base.state.tick - 1
    const old = pending[index]!
    const existing = old.received.get(player)
    if (existing) {
      if (!same(existing, choice)) throw new Conflict({ tick, player })
      return update("Duplicate")
    }
    const received = new Map(old.received).set(player, choice)
    if (same(old.choices[order.indexOf(player)]!, choice)) {
      pending[index] = { ...old, received, missing: Object.freeze(old.missing.filter(id => id !== player)) }
      return update("Applied")
    }
    const replacement = pending.slice(0, index)
    for (let i = index; i < pending.length; i++) {
      replacement.push(simulate(replacement.at(-1) ?? base, i === index ? received : pending[i]!.received))
    }
    pending = replacement
    return update("Applied", { from: tick, through: tip().state.tick })
  }

  function fingerprint(point: Point) {
    return point.state.tick % rules.hashInterval === 0 ? hash(scene.checkpoint(point.state)) : undefined
  }

  function confirm(match: string) {
    const first = pending[0]
    if (!first) throw new NothingToConfirm()
    const packet = wire.frame(match, first.state.tick, first.choices, fingerprint(first))
    base = { state: first.state, choices: first.choices }
    pending.shift()
    return { packet, frame: first.frame }
  }

  /** Verify a contiguous run of authority frames, then replay only the remaining speculative tail. */
  function reconcile(frames: readonly Authority<L, C>[]) {
    let point = base
    const confirmed: Scene.Frame<D>[] = []
    let rollback: Rollback | undefined
    for (const [i, data] of frames.entries()) {
      const old = pending[i]
      if (old && !rollback && !old.choices.every((c, j) => same(c, data.players[j]!))) {
        rollback = { from: data.tick, through: tip().state.tick }
      }
      const result = old && !rollback ? old : simulate(point, new Map(), data.players)
      if (data.hash !== undefined) {
        const actual = fingerprint(result)!
        if (data.hash !== actual) throw new Desync({ tick: data.tick, expected: data.hash, actual })
      }
      confirmed.push(result.frame)
      point = { state: result.state, choices: data.players }
    }
    const tail = pending.slice(frames.length)
    if (rollback) {
      for (let i = 0; i < tail.length; i++) {
        tail[i] = simulate(tail[i - 1] ?? point, tail[i]!.received)
      }
    }
    base = point
    pending = tail
    return { confirmed, result: update("Applied", rollback) }
  }

  return {
    get base() { return base },
    prediction: () => ({ lead: tip().state.tick - base.state.tick, rollbacks }),
    pendingThrough(player: P) {
      return pending.findLast(step => step.received.has(player))?.state.tick ?? base.state.tick
    },
    next, check, append, update, correct, confirm, reconcile,
    state(): State<D, P> {
      return Object.freeze({
        predicted: tip().state, confirmed: base.state, missing: pending.at(-1)?.missing ?? Object.freeze([]),
        rollbacks, lastRollback
      })
    },
    clear() { pending = [] }
  }
}
