import type * as Input from "../Input.js"
import type * as Scene from "../Scene.js"
import { TickFailed } from "../internal/errors.js"
import { sync } from "../internal/simulation.js"
import { measured, type Probe } from "../internal/trace.js"
import { hash } from "../replay/Snapshot.js"
import type { Definition } from "./definition.js"
import { Conflict, Desync, NothingToConfirm, WindowExceeded } from "./errors.js"
import { type Authority, type Choice, type Command, type protocol, same, sameInput } from "./wire.js"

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

/** One player's actual data for one tick. The input and the commands can arrive in different packets. */
export interface Contribution<L extends Input.Layout, C> {
  readonly input: Input.State<L> | undefined
  readonly commands: readonly Command<C>[]
}

/** The committed point, a bounded replaceable suffix and data queued for later ticks. Edits stage before publishing. */
export function timeline<D extends Scene.Spec, P extends string, L extends Input.Layout, C, E, R>(
  rules: Definition<D, P, L, C, E, R>, wire: ReturnType<typeof protocol<D, P, L, C, E, R>>,
  initial: Scene.State<D>, previous: readonly Choice<L, C>[], limit: number, probe: () => Probe | undefined
) {
  type Point = { readonly state: Scene.State<D>; readonly choices: readonly Choice<L, C>[] }
  type Received = ReadonlyMap<P, Contribution<L, C>>
  type Step = Point & Prediction<D, P> & { readonly received: Received }
  let base: Point = { state: initial, choices: previous }
  let pending: Step[] = []
  const queued = new Map<number, Received>()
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
    const { state } = before
    const tick = state.tick + 1
    try {
      const missing: P[] = []
      const choices = authoritative ?? order.map((player, i): Choice<L, C> => {
        const actual = received.get(player)
        if (!actual?.input) missing.push(player)
        const input = actual?.input ?? wire.predict(player, tick, before.choices[i]!.input)
        return { input, commands: actual?.commands ?? [] }
      })
      const players = Object.freeze(Object.fromEntries(order.map((id, i) => [id, choices[i]!.input]))) as
        Readonly<Record<P, Input.State<L>>>
      const input = rules.controls({ tick, state, order, players })
      sync(input)
      // Roster order, then send order: receipt i belongs to the i-th command of this tick.
      const actions = order.flatMap((player, i) => choices[i]!.commands.map(({ value: command }) => {
        const action = rules.intent!({ tick, state, player, command })
        sync(action)
        return action
      }))
      const batch = { input, actions }
      const meter = probe()
      const frame = meter ? measured(meter, scene.step, state, batch) : scene.step(state, batch)
      return { state: frame.state, frame, received, choices, missing: Object.freeze(missing) }
    } catch (cause) {
      throw new TickFailed({ tick, cause })
    }
  }

  function update(_tag: Update["_tag"], rollback?: Rollback): Update {
    if (rollback) {
      rollbacks++
      lastRollback = Object.freeze(rollback)
    }
    return Object.freeze({ _tag, confirmed: base.state.tick, predicted: tip().state.tick, rollback })
  }

  /** Combine late data with what a tick already holds. Undefined means nothing new arrived. */
  function merge(
    tick: number, player: P, current: Contribution<L, C> | undefined,
    input: Input.State<L> | undefined, commands: readonly Command<C>[]
  ): Contribution<L, C> | undefined {
    const known = current?.input
    if (input && known && !sameInput(known, input)) throw new Conflict({ tick, player })
    if ((!input || known) && !commands.length) return
    const all = commands.length ? wire.admit([...current?.commands ?? [], ...commands]) : current?.commands ?? []
    return { input: known ?? input, commands: all }
  }

  /**
   * Add a player's late input or commands to an open tick: queue them for a future tick, or correct a prediction.
   * A matching input still pins that player against later corrections.
   */
  function contribute(tick: number, player: P, input: Input.State<L> | undefined, commands: readonly Command<C>[]) {
    const index = tick - base.state.tick - 1
    const old = pending[index]
    if (!old) {
      const batch = queued.get(tick)
      const contribution = merge(tick, player, batch?.get(player), input, commands)
      if (!contribution) return update("Duplicate")
      queued.set(tick, new Map(batch).set(player, contribution))
      return update("Buffered")
    }
    const contribution = merge(tick, player, old.received.get(player), input, commands)
    if (!contribution) return update("Duplicate")
    const received = new Map(old.received).set(player, contribution)
    if (!commands.length && sameInput(old.choices[order.indexOf(player)]!.input, contribution.input!)) {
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

  /** Predict the next tick from the data queued for it, or from the given data. */
  function append(received?: Received): Prediction<D, P> {
    const tick = next()
    check(tick)
    const result = simulate(tip(), received ?? queued.get(tick) ?? new Map())
    queued.delete(tick)
    pending.push(result)
    return Object.freeze({ frame: result.frame, missing: result.missing })
  }

  function fingerprint(point: Point) {
    return point.state.tick % rules.hashInterval === 0 ? hash(scene.checkpoint(point.state)) : undefined
  }

  function confirm(match: string, heard: readonly number[]) {
    const first = pending[0]
    if (!first) throw new NothingToConfirm()
    const packet = wire.frame(match, first.state.tick, first.choices, heard, fingerprint(first))
    base = { state: first.state, choices: first.choices }
    pending.shift()
    return { packet, frame: first.frame }
  }

  /**
   * Verify a contiguous run of authority frames, then replay only the remaining speculative tail.
   * A player's commands that missed their predicted tick move to the first tick still open.
   */
  function reconcile(frames: readonly Authority<L, C>[], player?: P, carried: readonly Command<C>[] = []) {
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
    const first = tail[0]
    if (player !== undefined && carried.length && first) {
      const current = first.received.get(player)
      const commands = [...carried, ...current?.commands ?? []]
      tail[0] = { ...first, received: new Map(first.received).set(player, { input: current?.input, commands }) }
      rollback ??= { from: first.state.tick, through: tip().state.tick }
    }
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
    /** The last open tick that holds data from this player. */
    pendingThrough(player: P) {
      let through = pending.findLast(step => step.received.has(player))?.state.tick ?? base.state.tick
      for (const [tick, batch] of queued) if (tick > through && batch.has(player)) through = tick
      return through
    },
    next, check, append, update, contribute, confirm, reconcile,
    state(): State<D, P> {
      return Object.freeze({
        predicted: tip().state, confirmed: base.state, missing: pending.at(-1)?.missing ?? Object.freeze([]),
        rollbacks, lastRollback
      })
    },
    clear() {
      pending = []
      queued.clear()
    }
  }
}
