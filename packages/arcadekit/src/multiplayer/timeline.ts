import { Capture, type Completed } from "../internal/keyed.js"
import type * as Player from "../Player.js"
import type * as Input from "../Input.js"
import type * as Scene from "../Scene.js"
import { TickFailed } from "../internal/errors.js"
import { measured, type Probe } from "../internal/trace.js"
import { hash } from "../replay/Snapshot.js"
import type { Bound } from "./definition.js"
import { Conflict, Desync, NothingToConfirm, WindowExceeded } from "./errors.js"
import { type Authority, type Choice, type Command, type Queued, type protocol, same, sameInput } from "./wire.js"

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
export function timeline<D extends Scene.Spec, P extends string, L extends Input.Layout, E, R>(
  rules: Bound<D, P, L, E, R>, wire: ReturnType<typeof protocol<P, L, Player.Intent<D>>>,
  initial: Scene.State<D>, previous: readonly Choice<L, Player.Intent<D>>[], limit: number, probe: () => Probe | undefined, capture = false
) {
  type C = Player.Intent<D>
  type Point = { readonly state: Scene.State<D>; readonly choices: readonly Choice<L, C>[] }
  type Received = ReadonlyMap<P, Contribution<L, C>>
  type Step = Point & Prediction<D, P> & { readonly received: Received; readonly completed: Completed | undefined }
  let base: Point = { state: initial, choices: previous }
  let pending: Step[] = []
  const queued = new Map<number, Received>()
  let rollbacks = 0
  let lastRollback: Rollback | undefined
  const { scene, players: order } = rules
  const neutral = wire.neutral()
  const tip = () => pending.at(-1) ?? base
  const next = () => tip().state.tick + 1
  function check(tick: number) {
    const confirmed = base.state.tick
    if (!Number.isSafeInteger(tick) || tick - confirmed > limit) {
      throw new WindowExceeded({ tick, confirmed, maxPrediction: limit })
    }
  }

  function simulate(before: Point, received: Received, authoritative?: readonly Choice<L, C>[], players = before.state.players): Step {
    const { state } = before
    const tick = state.tick + 1
    try {
      const missing: P[] = []
      const choices = authoritative ?? order.map((player, i): Choice<L, C> => {
        const current = players[i]!
        const prior = state.players[i]!
        if (!current.present || !prior.present || current.member !== prior.member) return neutral[i]!
        const actual = received.get(player)
        if (!actual?.input) missing.push(player)
        const input = actual?.input ?? wire.predict(player, tick, before.choices[i]!.input)
        return { input, commands: actual?.commands ?? [] }
      })
      // The same slot-ordered frames drive local play, prediction and confirmation.
      const completed: Completed | undefined = capture ? new Map() : undefined
      const batch = {
        [Capture]: completed, roster: players,
        players: choices.map(({ input, commands }) => ({
          input, commands: commands.map(command => command.value)
        })) as readonly Scene.PlayerFrame<D>[]
      }
      const meter = probe()
      const frame = meter ? measured(meter, scene.step, state, batch) : scene.step(state, batch)
      return { state: frame.state, frame, received, choices, completed, missing: Object.freeze(missing) }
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
   * Pin the sampled controls to their packet tick. A retry can cross one or more command
   * deadlines ahead of confirmation. Walk backwards so every request and its predecessors
   * fit their last legal ticks in send order. Stage the whole packet before committing edits.
   */
  function contribute(tick: number, player: P, input: Input.State<L> | undefined, commands: readonly Queued<C>[]) {
    const groups = new Map<number, Command<C>[]>()
    if (input) groups.set(tick, [])
    let at = tick
    for (let i = commands.length - 1; i >= 0; i--) {
      const command = commands[i]!
      at = Math.min(at, command.until ?? at)
      const group = groups.get(at)
      if (group) group.push(command)
      else groups.set(at, [command])
    }

    const staged = new Map<number, Received>()
    let from = pending.length
    for (const [target, group] of groups) {
      const index = target - base.state.tick - 1
      const old = pending[index]
      const batch = old?.received ?? queued.get(target)
      const change = merge(target, player, batch?.get(player), target === tick ? input : undefined, group.reverse())
      if (!change) continue
      const received = new Map(batch).set(player, change)
      // A matching sample pins this player without forcing a resimulation.
      if (old && !commands.length && sameInput(old.choices[order.indexOf(player)]!.input, input!)) {
        pending[index] = { ...old, received, missing: Object.freeze(old.missing.filter(id => id !== player)) }
        return update("Applied")
      }
      staged.set(target, received)
      from = Math.min(from, index)
    }
    if (!staged.size) return update("Duplicate")
    const through = tip().state.tick
    const rollback = from < pending.length ? { from: base.state.tick + from + 1, through } : undefined
    if (rollback) {
      const replacement = pending.slice(0, from)
      for (let i = from; i < pending.length; i++) {
        const step = pending[i]!
        replacement.push(simulate(replacement.at(-1) ?? base, staged.get(step.state.tick) ?? step.received, undefined, step.frame.roster))
      }
      pending = replacement
    }
    for (const [target, batch] of staged) if (target > through) queued.set(target, batch)
    return rollback ? update("Applied", rollback) : update("Buffered")
  }

  function append(received?: Received, players?: readonly Player.Status[]): Prediction<D, P> {
    const tick = next()
    check(tick)
    const result = simulate(tip(), received ?? queued.get(tick) ?? new Map(), undefined, players)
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
    const packet = wire.frame(match, first.state.tick, first.choices, heard, fingerprint(first), first.frame.roster)
    base = { state: first.state, choices: first.choices }
    pending.shift()
    return { packet, frame: first.frame, completed: first.completed }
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
      if (old && !rollback && (data.roster || !old.choices.every((c, j) => same(c, data.players[j]!)))) {
        rollback = { from: data.tick, through: tip().state.tick }
      }
      const result = old && !rollback ? old : simulate(point, new Map(), data.players, data.roster)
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
    discardQueued(player: P) {
      for (const [tick, batch] of queued) {
        if (!batch.has(player)) continue
        const remaining = new Map(batch)
        remaining.delete(player)
        if (remaining.size) queued.set(tick, remaining)
        else queued.delete(tick)
      }
    },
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
