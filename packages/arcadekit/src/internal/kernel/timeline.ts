/**
 * Rollback for a simulation: confirmed frames behind a predicted tail, corrected by re-running the tick.
 *
 * A frame that has not arrived is predicted by `predict`, so held values repeat and a press never does. When a real
 * frame contradicts a prediction, the commit before the first wrong tick is restored and every tick from there is run
 * again. Nothing else is kept: the state of a tick is `State`, which is what a checkpoint holds, so restoring is free.
 *
 * An axis moves a full step in a tick at most. Of a wheel that turned further a tick takes one step and leaves the rest
 * to the next. The input of a tick is what it took, so a peer and a replay that are given it need not know of the rest.
 */
import { type Frame, merge, neutral, predict } from "../../input/frame.js"
import { hash } from "../../replay/values.js"
import { Desync, WindowExceeded } from "../errors.js"
import { fit, said } from "../input.js"
import { named, save } from "./checkpoint.js"
import { alike, type Member, members } from "./players.js"
import type { Program } from "./program.js"
import type { Fact, Input, Note, Probe, State } from "./records.js"

/** What enters a tick, and what a wheel turned beyond the step it takes, by member. The next tick takes that in. */
interface Entered {
  readonly input: Input
  /**
   * Each member's own frame, sent or predicted, without what was added beside it. The next tick is predicted from
   * this, so what was added happens in one tick and leaves nothing behind that could pile up.
   */
  readonly own: Readonly<Record<string, Frame>>
  readonly over: ReadonlyMap<string, Frame>
}

/** One tick: what entered it, the commit it produced, and what its nodes announced. */
interface Step extends Entered {
  readonly state: State
  /** Collected while the tick runs, so confirming a prediction that still holds needs no second run. */
  readonly facts: readonly Fact[]
}

/** What players have actually sent for one tick, and what the authority said of it. */
interface Draft {
  readonly frames: Map<string, Frame>
  /** Everybody in the match from this tick on. */
  players?: readonly Member[]
  told?: readonly Note[]
  /** What happens once in this tick beside a member's own frame, as `Timeline.add` was given it. */
  readonly beside: Map<string, Frame>
}

/** A tick whose whole past is known. The simulation never revisits it. */
export interface Confirmed {
  readonly tick: number
  readonly state: State
  readonly input: Input
  /** The fingerprint of the checkpoint, on the ticks `hashInterval` covers. */
  readonly hash: string | undefined
  /** What the game announced in this tick, in order. A page hears each of them once. */
  readonly facts: readonly Fact[]
  /** Whether the prediction of this tick did not hold. */
  readonly corrected: boolean
}

export interface Options {
  /** Every confirmed tick, in tick order, exactly once. This is the hook a local tier listens on. */
  readonly onConfirmed?: (confirmed: Confirmed) => void
  /** Fingerprint every nth confirmed tick, for `verify`. Zero never fingerprints. */
  readonly hashInterval?: number
  /**
   * How many confirmed ticks of input and how many fingerprints to keep, so that a session of any length holds
   * bounded memory. A host resending a confirmed tick, and a peer answering a fingerprint, must be within it.
   * Ten seconds at 60 Hz by default.
   */
  readonly retain?: number
  /** How far the prediction may run ahead of the confirmed tick. */
  readonly maxPrediction?: number
  /**
   * Run a tick only once it is settled. A room shows nobody what it predicts, so a frame that comes late costs it no second
   * run. What it calls `predicted` is then the newest tick that has run, which is the confirmed one.
   */
  readonly waits?: boolean
  /**
   * What opens each simulated tick, asked once before the tick runs, rollbacks included. A development tool sets it
   * and takes it away again, so a session nobody watches pays one call and allocates nothing more.
   */
  readonly watch?: () => Probe | undefined
}

/** One rollback. */
export interface Correction {
  /** The first tick that ran again. */
  readonly tick: number
  /** How many ticks ran again, up to the newest predicted one. */
  readonly depth: number
}

/** How the prediction of a match is doing. The counts are totals since this machine joined. */
export interface Progress {
  /** The newest tick that every machine agrees on. */
  readonly confirmed: number
  /** The newest tick this machine has run. */
  readonly predicted: number
  /** Times a simulated tick had to be run again. */
  readonly rollbacks: number
  /** Confirmed ticks whose prediction did not hold. */
  readonly mispredicted: number
  /** The latest of the `rollbacks`, or `undefined` before the first. Its depth is what a player feels. */
  readonly corrected: Correction | undefined
  /** Members of the newest tick whose frame is still a guess. */
  readonly missing: readonly string[]
}

export interface Timeline {
  /** The newest commit whose whole past is known. */
  readonly confirmed: State
  /** The tip of the predicted run, which is what the player is shown. */
  readonly predicted: State
  /** Every predicted commit after the confirmed one, in tick order. */
  readonly tail: readonly State[]
  readonly progress: () => Progress
  /** What a member actually sent for a tick. Late, early and repeated submissions are all accepted. */
  readonly submit: (tick: number, player: string, frame: Frame) => void
  /**
   * Add to an open tick what happens once in it, beside whatever frame the member has or gets for that tick: what a
   * late frame did, and what was pressed for a member another machine plays.
   */
  readonly add: (tick: number, player: string, once: Frame) => void
  /**
   * Predict a member from this frame instead of the one confirmed last. It came too late for its own tick, but it is
   * newer than anything the confirmed ticks hold, so it says better what the member does now.
   */
  readonly hold: (player: string, frame: Frame) => void
  /**
   * Forget what a player who left sent ahead of the match. A tick already simulated that waits for the player gets a
   * neutral frame, and every later one is open again, so whoever plays that member next inherits nothing.
   */
  readonly withdraw: (player: string) => void
  /**
   * Everybody who is in the match on a tick, and who of them is here. It holds for later ticks until another list is
   * given. Those who join in one tick get their slots in this order.
   */
  readonly enroll: (tick: number, players: readonly Member[]) => void
  /** What the authority says in one tick. Nobody predicts it, so a tick that ran without it runs again. */
  readonly tell: (tick: number, notes: readonly Note[]) => void
  /** Go one more tick on from what is known, predicting the rest. */
  readonly advance: () => void
  /** Declare every frame up to and including `tick` final, which confirms those ticks in order. */
  readonly settle: (through: number) => void
  /** The checkpoint of the confirmed commit. */
  readonly checkpoint: () => string
  /** The fingerprint a peer must agree with, or `undefined` when this tick was not fingerprinted. */
  readonly fingerprint: (tick: number) => string | undefined
  /** Compare a peer's fingerprint of a confirmed tick. An unknown tick is not an answer, so it passes. */
  readonly verify: (tick: number, expected: string) => void
  /** The retained confirmed ticks, oldest first. A session keeps `retain` of them and forgets the rest. */
  readonly confirmedInputs: readonly Input[]
  /** The input of one confirmed tick, or `undefined` once it has fallen out of the retained window. */
  readonly inputAt: (tick: number) => Input | undefined
  /** The members whose real frame for a tick has arrived. Everyone else in that tick is predicted. */
  readonly arrived: (tick: number) => readonly string[]
}


/**
 * Open a timeline on a committed state.
 *
 * @category Rollback
 * @since 1.0.0-alpha.3
 */
export function sessionTimeline(program: Program, start: State, options: Options = {}): Timeline {
  const {
    onConfirmed, hashInterval = 0, maxPrediction = Number.MAX_SAFE_INTEGER, retain = 600, waits = false, watch
  } = options
  if (!Number.isSafeInteger(retain) || retain < 1) throw new RangeError("Invalid retention window")
  /** Two runs of one tick are the same when their commits are, worlds included. */
  const same = (a: State, b: State) => program.compare(a) === program.compare(b)
  let base: Step = {
    input: { players: members(start.players), frames: {} }, own: {}, over: new Map(), state: start, facts: []
  }
  /** Run one tick and keep what it emitted, which is all a later confirmation of that tick needs. */
  const step = (from: State, { input, own, over }: Entered): Step => {
    const facts: Fact[] = []
    const watching = watch?.()
    const probe: Probe = watching === undefined
      ? { emitted: fact => facts.push(fact) }
      : {
        ...watching,
        emitted: fact => {
          facts.push(fact)
          watching.emitted?.(fact)
        }
      }
    return { input, own, over, state: program.tick(from, input, probe), facts }
  }
  /** The ticks after the base that have run. */
  const tail: Step[] = []
  /** The newest tick there is. In a timeline that waits it has not run yet. */
  let newest = start.tick
  const sent = new Map<number, Draft>()
  const fingerprints = new Map<number, string>()
  const confirmedInputs: Input[] = []
  /** The tick of `confirmedInputs[0]`, so an index survives the oldest entries being forgotten. */
  let oldest = start.tick + 1
  /** The newest late frame of a member, until the next confirmed tick has taken it in. */
  const holds = new Map<string, Frame>()
  let dirty: number | undefined
  let rollbacks = 0
  let mispredicted = 0
  let correction: Correction | undefined

  const tip = () => tail.at(-1) ?? base
  const stepAt = (tick: number) => tick === base.state.tick ? base : tail[tick - base.state.tick - 1]
  const draft = (tick: number) => {
    const found = sent.get(tick)
    if (found) return found
    const made: Draft = { frames: new Map(), beside: new Map() }
    sent.set(tick, made)
    return made
  }

  /** Who is in the match on a tick: the newest list given at or before it, else the one the base ran with. */
  function playersAt(tick: number): readonly Member[] {
    for (let at = tick; at > base.state.tick; at--) {
      const given = sent.get(at)?.players
      if (given) return given
    }
    return base.input.players
  }

  const joined = (once: Frame | undefined, frame: Frame) => once === undefined ? frame : merge(once, frame)

  /** A member's frame for a tick, with what the tick before left over and what was added beside it. */
  const entering = (tick: number, player: string, frame: Frame) =>
    fit(joined(stepAt(tick - 1)?.over.get(player), joined(sent.get(tick)?.beside.get(player), frame)))

  /** What enters a tick: the frames that arrived, and a prediction of the previous frame for the rest. */
  function plan(tick: number): Entered {
    const ran = stepAt(tick - 1)?.own ?? {}
    const previous = tick === base.state.tick + 1 ? { ...ran, ...Object.fromEntries(holds) } : ran
    const given = sent.get(tick)
    const players = playersAt(tick)
    const own = players.map(({ id: player }) =>
      [player, given?.frames.get(player) ?? predict(previous[player] ?? neutral)] as const)
    const over = new Map<string, Frame>()
    const frames = own.map(([player, frame]) => {
      const [took, left] = entering(tick, player, frame)
      if (left !== undefined) over.set(player, left)
      return [player, took] as const
    })
    return {
      input: { players, frames: Object.fromEntries(frames), ...(given?.told?.length && { told: given.told }) },
      own: Object.fromEntries(own),
      over
    }
  }

  /** Run every tick up to this one that has not run yet. */
  const run = (through: number) => {
    for (let tick = tip().state.tick + 1; tick <= through; tick++) tail.push(step(tip().state, plan(tick)))
  }

  /** Re-run every simulated tick from `dirty`, because what entered it has changed. */
  function resolve(count: boolean) {
    const from = dirty
    dirty = undefined
    // A tick at or below the confirmed point is settled, and one above the tip has not been simulated yet.
    if (from === undefined || from <= base.state.tick || from > tip().state.tick) return
    const through = tip().state.tick
    tail.length = Math.max(0, from - base.state.tick - 1)
    if (count) {
      rollbacks++
      correction = Object.freeze({ tick: from, depth: through - from + 1 })
    }
    run(through)
  }

  const mark = (tick: number) => {
    if (tick > base.state.tick && tick <= tip().state.tick) dirty = Math.min(dirty ?? tick, tick)
  }

  const submit = (tick: number, player: string, frame: Frame) => {
    if (tick <= base.state.tick) return // Its past is settled; a late copy changes nothing.
    draft(tick).frames.set(player, frame)
    const done = stepAt(tick)
    const ran = done?.input.frames[player]
    if (done === undefined || ran === undefined) return mark(tick)
    // A frame that has not arrived is predicted by repeating the held one, and players hold an input for many
    // ticks at a time, so the tail has usually run this tick with exactly this frame. Then nothing it produced is
    // stale, and confirming the tick needs neither a second run nor a comparison of the two commits.
    const [now, left] = entering(tick, player, frame)
    if (JSON.stringify(done.over.get(player)) !== JSON.stringify(left)) return mark(tick)
    if (JSON.stringify(done.own[player]) === JSON.stringify(frame)) return
    if (said(ran) !== said(now)) return mark(tick)
    // Only neutral entries differ, as after a click: the next frame no longer names a button that no device drives.
    // The commit stands, and the tick keeps the frame that was sent, so every peer records the same match.
    tail[tick - base.state.tick - 1] = {
      ...done,
      input: { ...done.input, frames: { ...done.input.frames, [player]: now } },
      own: { ...done.own, [player]: frame }
    }
  }

  return {
    get confirmed() { return base.state },
    get predicted() { return tip().state },
    get tail() { return tail.map(({ state }) => state) },
    confirmedInputs: confirmedInputs as readonly Input[],
    inputAt: tick => confirmedInputs[tick - oldest],
    arrived: tick => [...(sent.get(tick)?.frames.keys() ?? [])],
    progress: () => {
      const known = sent.get(newest)?.frames
      return Object.freeze({
        confirmed: base.state.tick,
        predicted: newest,
        rollbacks,
        mispredicted,
        corrected: correction,
        missing: Object.freeze(newest === base.state.tick ? [] : playersAt(newest).flatMap(({ id }) => known?.has(id) ? [] : [id]))
      })
    },
    submit,
    add(tick, player, once) {
      if (tick <= base.state.tick) return
      const { beside } = draft(tick)
      beside.set(player, joined(beside.get(player), once))
      mark(tick)
    },
    hold(player, frame) {
      const next = base.state.tick + 1
      holds.set(player, frame)
      // The tick has a frame of its own, or it was already predicted with what this one holds.
      if (sent.get(next)?.frames.has(player)) return
      const ran = stepAt(next)?.own[player]
      if (ran === undefined || said(predict(ran)) !== said(predict(frame))) mark(next)
    },
    withdraw(player) {
      holds.delete(player)
      for (let tick = base.state.tick + 1; tick <= newest; tick++) {
        if (playersAt(tick).some(({ id }) => id === player) && !sent.get(tick)?.frames.has(player)) submit(tick, player, neutral)
      }
      for (const [tick, { frames }] of sent) if (tick > newest) frames.delete(player)
    },
    enroll(tick, players) {
      if (tick <= base.state.tick) return
      const last = playersAt(tick), given = draft(tick).players = alike(last, players) ? last : members(players)
      // The list holds for the ticks after it too, so re-running from here covers them all.
      const ran = stepAt(tick)?.input.players
      if (ran === undefined || !alike(ran, given)) mark(tick)
    },
    tell(tick, notes) {
      if (tick <= base.state.tick) return
      draft(tick).told = notes
      if (JSON.stringify(stepAt(tick)?.input.told ?? []) !== JSON.stringify(notes)) mark(tick)
    },
    advance() {
      resolve(true)
      const tick = newest + 1
      if (tick - base.state.tick > maxPrediction) {
        throw new WindowExceeded({ tick, confirmed: base.state.tick, maxPrediction })
      }
      newest = tick
      if (!waits) run(tick)
    },
    settle(through) {
      while (base.state.tick < through) {
        const tick = base.state.tick + 1
        // A frame that arrived after this tick was predicted leaves that prediction stale, so run the tail again
        // before reading it. Everything else in the tail chains from a commit this loop has not changed.
        const guess = dirty === tick ? tail[0]?.state : undefined
        if (guess !== undefined) resolve(true)
        // Otherwise the prediction ran with the frames this tick is now confirmed with, and the simulation is a
        // function of those, so running it again would only repeat the work and encode every world twice to prove it.
        if (tail.length === 0) run(tick)
        const ahead = tail[0]!
        const { facts, input, state } = ahead
        const corrected = guess !== undefined && !same(guess, state)
        if (corrected) mispredicted++
        base = ahead
        newest = Math.max(newest, tick)
        holds.clear()
        tail.shift()
        sent.delete(tick)
        confirmedInputs.push(input)
        // Both buffers are windows: a session that runs for hours holds no more than a session that just started.
        while (confirmedInputs.length > retain) {
          confirmedInputs.shift()
          oldest++
        }
        const digest = hashInterval > 0 && tick % hashInterval === 0
          ? hash(JSON.parse(named(program, state)))
          : undefined
        if (digest !== undefined) {
          fingerprints.set(tick, digest)
          for (const at of fingerprints.keys()) {
            if (fingerprints.size <= retain) break
            fingerprints.delete(at)
          }
        }
        onConfirmed?.(Object.freeze({ tick, state, input, hash: digest, facts: Object.freeze(facts), corrected }))
      }
    },
    checkpoint: () => save(program, base.state),
    fingerprint: tick => fingerprints.get(tick),
    verify(tick, expected) {
      const actual = fingerprints.get(tick)
      if (actual !== undefined && actual !== expected) throw new Desync({ tick, expected, actual })
    }
  }
}
