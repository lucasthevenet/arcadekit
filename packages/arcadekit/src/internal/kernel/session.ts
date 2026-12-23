/**
 * A simulation behind a session: the clock, the seed, the roster, the player frames and the checkpoint of one subtree.
 *
 * `Session.local` and `Session.online` are the values a local scene selects as a child. Both compile to the same
 * `Plan`, which is plain data, and `open` turns a plan into a running session. The
 * local tier's commit calls it for a selected child and `Session.run` for a headless one.
 */
import * as Cause from "effect/Cause"
import type * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import type * as Scope from "effect/Scope"
import { type Frame, neutral } from "../../input/frame.js"
import type * as Policy from "../../Policy.js"
import { recorder, type Recording } from "../../replay/recording.js"
import { freeze } from "../data.js"
import { PolicyBusy, TickFailed } from "../errors.js"
import { Id as PlayerId } from "../../Player.js"
import { type AnyLogic, compiledOf, recordOf } from "./contract.js"
import { load, save } from "./checkpoint.js"
import { program, type Program } from "./program.js"
import { type Reads, reads } from "./reading.js"
import { type Fact, type Model, nodeAt, type Note, type Probe, type Record_, type State } from "./records.js"
import { type Progress, sessionTimeline, type Timeline } from "./timeline.js"

/**
 * What a session is, as data. A local scene selects one; `open` runs it, unless it is `"replica"`, which no machine
 * but the authority runs: that peer is sent a projection of the committed tree and never the tree itself.
 */
export interface Plan {
  readonly mode: "local" | "online" | "replica"
  /** Stations on this machine. Seat n plays roster slot n. Live on a local session. */
  readonly seats: number
  readonly seed: number
  /** Stop the clock. Only a local session may: nobody stops a simulation others share. */
  readonly frozen: boolean
  /** Online only: the room this session joins. */
  readonly room: string | undefined
  /** Replica only: how far ahead of the newest view received this peer sends its frames. */
  readonly lead: number | undefined
  /** A checkpoint to start from instead of `init`, which is how a tree resumes a saved game. */
  readonly resume: string | undefined
  readonly props: Model
  readonly key: string | undefined
}

/** A session a local scene selects as a child. `mount` is `"session"`, so the tiers cannot be mixed up. */
export interface Child<out L> {
  readonly logic: L
  readonly mount: "session"
  readonly key?: string
  readonly props?: Model
  readonly session: Plan
}

const seatIds = (count: number) => Array.from({ length: count }, (_, slot) => PlayerId.make(String(slot)) as string)

/** How far a prediction may run ahead of the confirmed tick when nobody says otherwise. */
export const defaultWindow = 12
/** How many events may wait for their policies before the match stops instead of falling further behind. */
const policyLimit = 64

export interface OpenOptions<E = never, R = never> {
  /** Policies of this session. They run only when this machine is the authority. */
  readonly policies?: readonly Policy.Authority<E, R>[]
  /** The member this machine plays as the authority. A local session is always its own authority. */
  readonly authority?: string
  /**
   * Online only. An authority confirms a tick as soon as every member's frame is in, and runs the policies of that
   * tick. A client predicts and waits to be told. A local session is always the authority of its own simulation.
   */
  readonly role?: "authority" | "client"
  /** Record every confirmed tick as a recording. */
  readonly record?: boolean
  /** Anchor a recording, and fingerprint an online match, every nth confirmed tick. Zero does neither. */
  readonly checkpointInterval?: number
  /** How far a prediction may run ahead of the confirmed tick. Online only. */
  readonly maxPrediction?: number
  /**
   * Online authority only. How many ticks it holds open for a member whose frame has not arrived. It confirms a tick
   * as soon as every member's frame is in, and after this many ticks it confirms anyway with what it predicted, so
   * that one stalled or departed peer cannot freeze the match. Half the prediction window by default.
   */
  readonly confirmationDelay?: number
  /**
   * How many confirmed ticks of input and how many fingerprints the timeline keeps, so a session of any length
   * holds bounded memory. Ten seconds at 60 Hz by default.
   */
  readonly retain?: number
  /** Seconds one tick stands for. */
  readonly dt?: number
  /** Start from this checkpoint instead of from `init`, which is how a peer joins a match in progress. */
  readonly checkpoint?: string
}

export interface Running<E = never, R = never> extends Reads {
  readonly plan: Plan
  readonly program: Program
  /** The rollback timeline. The wire and the host drive late frames and confirmations through it. */
  readonly line: Timeline
  /** The predicted commit: what reads and drawing use. */
  readonly state: State
  /** The newest commit whose whole past is known. */
  readonly confirmed: State
  readonly progress: () => Progress
  /** Confirmed events, in tick order, each one once. A local scene hears exactly this. */
  readonly heard: readonly Fact[]
  /** Every fact confirmed since the previous call, handed out exactly once so the queue stays bounded. */
  readonly drain: () => readonly Fact[]
  /** Queue a player message for the next tick. It is dropped unless the target accepts it from this player. */
  readonly send: (
    player: string, scene: string | { readonly name: string }, message: { readonly _tag: string }, key?: unknown
  ) => void
  /** Queue a player message for a node of this simulation by its path, which a local tree addresses it by. */
  readonly post: (player: string, note: Note) => void
  /** Take a player's queued messages into a frame, for a host that sends its own frames instead of calling `tick`. */
  readonly outgoing: (player: string, frame: Frame) => Frame
  /** Raise or lower the seat count of a local session. Raising admits a player, lowering lets one leave. */
  readonly seat: (count: number) => void
  /**
   * Watch every tick this session runs, rollbacks included. `open` is asked once before each tick and answers with
   * the probe for it, so a tool also learns where one tick ends and the next begins. Pass `undefined` to stop
   * watching; while nobody watches, a tick costs one call and allocates nothing more than it always did. Only one
   * tool may watch a session at a time.
   */
  readonly watch: (open: (() => Probe | undefined) | undefined) => void
  /** Stop or start the clock of a local session, which is how a tree pauses a game only this machine plays. */
  readonly freeze: (frozen: boolean) => void
  /**
   * One tick from this machine's frames. The policies of the ticks it confirms run in `home`, beside the ticks that
   * follow, and one that fails stops the next tick. Without a `home` this tick waits for them, which suits a test.
   */
  readonly tick: (frames?: Readonly<Record<string, Frame>>, home?: Scope.Scope) => Effect.Effect<State, TickFailed | E, R>
  /** Declare every frame up to a tick final. A host calls this when the authority says so. */
  readonly confirm: (through: number, home?: Scope.Scope) => Effect.Effect<State, TickFailed | E, R>
  readonly checkpoint: () => string
  /** The recording so far, or `undefined` when this session does not record. */
  readonly recording: () => Recording | undefined
}

/**
 * Run a session plan. Construction is synchronous, because a simulation starts no effects; only `tick` is an Effect,
 * and only because a policy may be. `services` are those of the program that opens it, which hold its physics solver.
 */
export function open<E = never, R = never>(
  child: Child<AnyLogic>, services: Context.Context<never>, options: OpenOptions<E, R> = {}
): Running<E, R> {
  const record = recordOf(child.logic)
  if (record === undefined) throw new TypeError("Expected the logic of a Scene.simulation")
  const plan = child.session
  if (plan.mode === "replica") throw new TypeError("A replicated session runs on its authority alone")
  const { policies = [], record: keep = false, checkpointInterval = 60, maxPrediction, retain, dt } = options
  const window = maxPrediction ?? defaultWindow
  const grace = options.confirmationDelay ?? Math.max(1, Math.floor(window / 2))
  if (!Number.isSafeInteger(grace) || grace < 1 || grace > window) {
    throw new RangeError("Expected a grace between one tick and the prediction window")
  }
  const role = plan.mode === "local" ? "authority" : options.role ?? "client"
  const authority = options.authority ?? (plan.mode === "local" ? seatIds(Math.max(plan.seats, 1))[0] : undefined)
  const game = program(record as Record_, {
    services, tier: "simulation", props: plan.props, ...(dt !== undefined && { dt })
  })

  let seats = plan.seats
  let frozen = plan.frozen
  const anchor = options.checkpoint ?? plan.resume
  const start = anchor === undefined ? game.start(seatIds(seats), plan.seed) : load(game, anchor)
  const heard: Fact[] = []
  const pending = new Map<string, Note[]>()
  const tape = keep
    ? recorder(game, start, { props: plan.props, checkpointInterval, ...(authority !== undefined && { authority }) })
    : undefined
  const confirmations: { readonly tick: number; readonly facts: readonly Fact[] }[] = []
  let watching: (() => Probe | undefined) | undefined

  const line = sessionTimeline(game, start, {
    watch: () => watching?.(),
    ...(authority !== undefined && { authority }),
    maxPrediction: window,
    ...(retain !== undefined && { retain }),
    // A fingerprint costs a whole checkpoint, so a session with no peer to compare it with takes none.
    hashInterval: plan.mode === "local" && options.role === undefined ? 0 : checkpointInterval,
    onConfirmed: confirmed => {
      heard.push(...confirmed.facts)
      tape?.add(confirmed)
      if (confirmed.facts.length > 0) confirmations.push({ tick: confirmed.tick, facts: confirmed.facts })
    }
  })

  /**
   * How far the authority may confirm: every tick whose frames are all in, and then, once the tail has filled the
   * grace, the ticks behind it anyway. A member who stalled or left is predicted for those, exactly as the old
   * `Multiplayer` host predicted a player whose packet never came, so one silent peer cannot stop the match.
   */
  function complete() {
    const { confirmed, predicted } = line.progress()
    let through = confirmed
    while (through < predicted) {
      const next = through + 1
      const heard = line.arrived(next)
      if (!line.confirmed.roster.every(player => heard.includes(player))) break
      through = next
    }
    return Math.max(through, predicted - grace)
  }

  const queue = (player: string) => {
    const found = pending.get(player)
    if (found) return found
    const made: Note[] = []
    pending.set(player, made)
    return made
  }

  /** Fold this machine's queued messages into one member's frame. */
  const carried = (player: string, frame: Frame): Frame => {
    const notes = pending.get(player)
    return notes === undefined || notes.length === 0
      ? frame
      : { ...frame, messages: [...frame.messages, ...notes] as Frame["messages"] }
  }

  /** Events a policy has still to handle, in tick order. One worker at a time takes them, so answers keep that order. */
  const waiting: { readonly tick: number; readonly fact: Fact; readonly policy: Policy.Authority<E, R> }[] = []
  let working = false
  let broken: Cause.Cause<E> | undefined

  const answer = Effect.gen(function*() {
    for (let next = waiting.shift(); next !== undefined; next = waiting.shift()) {
      const { tick, fact, policy } = next
      const answers = yield* policy.run({ tick, key: fact.key, event: fact.body })
      for (const { scene, key, message } of answers) {
        const to = nodeAt(line.predicted, scene, key)?.path
        if (to === undefined) continue // The scene is gone, so the result has nowhere to land.
        queue(authority!).push({ to, tag: message._tag, body: message })
      }
    }
  }).pipe(Effect.ensuring(Effect.sync(() => { working = false })))

  /**
   * Run the policies of every confirmed tick that carried events, then submit what they answered. Only the authority
   * does. A client also knows who the authority is, and a policy that ran on every machine would act once per player.
   */
  const settled = (home: Scope.Scope | undefined) => Effect.suspend<void, E, R>(() => {
    const due = confirmations.splice(0)
    if (role !== "authority" || authority === undefined) return Effect.void
    for (const { tick, facts } of due) {
      for (const fact of facts) {
        for (const policy of policies) {
          if (policy.scene === fact.scene && policy.tag === fact.tag) waiting.push({ tick, fact, policy })
        }
      }
    }
    if (working || waiting.length === 0) return Effect.void
    working = true
    if (home === undefined) return answer
    const worker = Effect.catchCause(answer, cause => Effect.sync(() => {
      if (!Cause.hasInterruptsOnly(cause)) broken = cause
    }))
    return Effect.flatMap(Effect.forkIn(worker, home, { startImmediately: true }), () =>
      broken === undefined ? Effect.void : Effect.failCause(broken))
  })

  /** A policy that failed, or fell too far behind, stops the match before the next tick changes anything. */
  const blocked = (tick: number): Effect.Effect<never, TickFailed | E> | undefined =>
    broken !== undefined ? Effect.failCause(broken)
      : waiting.length >= policyLimit ? Effect.fail(new TickFailed({ tick, cause: new PolicyBusy() }))
      : undefined

  return {
    plan,
    program: game,
    line,
    ...reads(() => line.predicted),
    get state() { return line.predicted },
    get confirmed() { return line.confirmed },
    progress: line.progress,
    heard: heard as readonly Fact[],
    drain: () => heard.splice(0, heard.length),
    send(player, scene, message, key) {
      const name = typeof scene === "string" ? scene : scene.name
      const to = nodeAt(line.predicted, name, key === undefined ? undefined : String(key))?.path
      if (to === undefined) return
      queue(player).push({ to, tag: message._tag, body: message })
    },
    post(player, note) {
      queue(player).push(note)
    },
    outgoing(player, frame) {
      const full = carried(player, frame)
      pending.delete(player)
      return full
    },
    seat(count) {
      if (plan.mode !== "local") throw new TypeError("Only a local session owns its seat count")
      if (!Number.isSafeInteger(count) || count < 1) throw new RangeError("Expected at least one seat")
      seats = count
    },
    freeze(next) {
      if (plan.mode !== "local") throw new TypeError("Only a local session owns its clock")
      frozen = next
    },
    watch(open) {
      if (open !== undefined && watching !== undefined) throw new Error("A tool already watches this session")
      watching = open
    },
    tick(frames = {}, home) {
      return Effect.suspend<State, TickFailed | E, R>(() => {
        if (frozen) return Effect.succeed(line.predicted)
        const next = line.progress().predicted + 1
        const stop = blocked(next)
        if (stop) return stop
        const local = plan.mode === "local"
        // A local session owns its roster. Online, the authority enrols each tick through the timeline.
        const mine = local ? seatIds(seats) : Object.keys(frames)
        try {
          if (local) line.enroll(next, mine)
          for (const player of mine) line.submit(next, player, carried(player, frames[player] ?? neutral))
          pending.clear()
          if (local) line.settle(next)
          else {
            line.advance()
            // The authority owes every peer a confirmation as soon as a tick's frames are all in.
            if (role === "authority") line.settle(complete())
          }
        } catch (cause) {
          return cause instanceof TickFailed ? Effect.fail(cause) : Effect.fail(new TickFailed({ tick: next, cause }))
        }
        return Effect.as(settled(home), line.predicted)
      })
    },
    confirm(through, home) {
      return Effect.suspend<State, TickFailed | E, R>(() => {
        const stop = blocked(through)
        if (stop) return stop
        try {
          line.settle(through)
        } catch (cause) {
          return cause instanceof TickFailed ? Effect.fail(cause) : Effect.fail(new TickFailed({ tick: through, cause }))
        }
        return Effect.as(settled(home), line.confirmed)
      })
    },
    checkpoint: () => save(game, line.confirmed),
    recording: () => tape?.snapshot()
  }
}

/** The shared half of `Session.local` and `Session.online`. */
export function declare(
  logic: AnyLogic, mode: Plan["mode"], options: {
    readonly seats?: number
    readonly seed?: number
    readonly frozen?: boolean
    readonly room?: string
    readonly lead?: number
    readonly resume?: string
    readonly props?: Model
    readonly key?: string | number
  }
): Child<AnyLogic> {
  if (compiledOf(logic.contract)?.tier !== "simulation") throw new TypeError("A session runs a Scene.simulation")
  const seats = options.seats ?? 1
  // A room may open its match before anyone has come, and admit every member as they arrive.
  if (!Number.isSafeInteger(seats) || seats < (mode === "local" ? 1 : 0)) {
    throw new RangeError("Expected at least one seat")
  }
  return freeze({
    logic,
    mount: "session" as const,
    ...(options.key !== undefined && { key: String(options.key) }),
    ...(options.props !== undefined && { props: options.props }),
    session: {
      mode,
      seats,
      seed: options.seed ?? 1,
      frozen: options.frozen ?? false,
      room: options.room,
      lead: options.lead,
      resume: options.resume,
      props: options.props ?? {},
      key: options.key === undefined ? undefined : String(options.key)
    }
  })
}
