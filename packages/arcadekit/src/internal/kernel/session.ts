/**
 * A simulation behind a session: the clock, the seed, the roster, the player frames and the checkpoint of one subtree.
 *
 * `Session.local` and `Session.online` are the values a local scene selects as a child. Both compile to the same
 * `Plan`, which is plain data, and `open` turns a plan into a running session. Phase 4 of
 * `design/rendering-api/PLAN.md` calls `open` from the local tier's commit instead of from `Session.run`; nothing else
 * about a session changes then, which is why the seam is one function.
 */
import * as Effect from "effect/Effect"
import { type Frame, neutral } from "../../input/frame.js"
import type * as Policy from "../../Policy.js"
import { recorder, type SessionRecording } from "../../replay/session.js"
import { freeze } from "../data.js"
import { TickFailed } from "../errors.js"
import { Id as PlayerId } from "../roster.js"
import { type AnyLogic, compiledOf, recordOf } from "./contract.js"
import { load, save } from "./checkpoint.js"
import { program, type Program } from "./program.js"
import type { Fact, Model, Note, Record_, State } from "./records.js"
import { type Progress, sessionTimeline, type Timeline } from "./timeline.js"

/** What a session is, as data. A local scene selects one; `open` runs it. */
export interface Plan {
  readonly mode: "local" | "online"
  /** Stations on this machine. Seat n plays roster slot n. Live on a local session. */
  readonly seats: number
  readonly seed: number
  /** Stop the clock. Only a local session may: nobody stops a simulation others share. */
  readonly frozen: boolean
  /** Online only: the room this session joins. */
  readonly room: string | undefined
  /** A format 5 checkpoint to start from instead of `init`, which is how a tree resumes a saved game. */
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
  /** Record every confirmed tick in replay format 9. */
  readonly record?: boolean
  /** Anchor and fingerprint every nth confirmed tick. */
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
  /** Start from this format 5 checkpoint instead of from `init`, which is how a peer joins a match in progress. */
  readonly checkpoint?: string
}

export interface Running<E = never, R = never> {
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
  readonly send: (player: string, scene: string, message: { readonly _tag: string }, key?: string) => void
  /** Queue a player message for a node of this simulation by its path, which a local tree addresses it by. */
  readonly post: (player: string, note: Note) => void
  /** Take a player's queued messages into a frame, for a host that sends its own frames instead of calling `tick`. */
  readonly outgoing: (player: string, frame: Frame) => Frame
  /** Raise or lower the seat count of a local session. Raising admits a player, lowering lets one leave. */
  readonly seat: (count: number) => void
  /** One tick from this machine's frames. The policies of the ticks it confirms run before it returns. */
  readonly tick: (frames?: Readonly<Record<string, Frame>>) => Effect.Effect<State, TickFailed | E, R>
  /** Declare every frame up to a tick final. A host calls this when the authority says so. */
  readonly confirm: (through: number) => Effect.Effect<State, TickFailed | E, R>
  readonly checkpoint: () => string
  /** The recording so far, or `undefined` when this session does not record. */
  readonly recording: () => SessionRecording | undefined
}

/** The path of the node a message is addressed to, found in the predicted tree. */
function pathOf(state: State, scene: string, key: string | undefined): string | undefined {
  const suffix = key === undefined ? `/${scene}` : `/${scene}:${key}`
  return state.nodes.find(node => node.path === scene || node.path.endsWith(suffix))?.path
}

/**
 * Run a session plan. Construction is synchronous, because a simulation starts no effects; only `tick` is an Effect,
 * and only because a policy may be.
 */
export function open<E = never, R = never>(child: Child<AnyLogic>, options: OpenOptions<E, R> = {}): Running<E, R> {
  const record = recordOf(child.logic)
  if (record === undefined) throw new TypeError("Expected the logic of a Scene.simulation")
  const plan = child.session
  const { policies = [], record: keep = false, checkpointInterval = 60, maxPrediction, retain, dt } = options
  const window = maxPrediction ?? defaultWindow
  const grace = options.confirmationDelay ?? Math.max(1, Math.floor(window / 2))
  if (!Number.isSafeInteger(grace) || grace < 1 || grace > window) {
    throw new RangeError("Expected a grace between one tick and the prediction window")
  }
  const role = plan.mode === "local" ? "authority" : options.role ?? "client"
  const authority = options.authority ?? (plan.mode === "local" ? seatIds(Math.max(plan.seats, 1))[0] : undefined)
  const game = program(record as Record_, { tier: "simulation", props: plan.props, ...(dt !== undefined && { dt }) })

  let seats = plan.seats
  const anchor = options.checkpoint ?? plan.resume
  const start = anchor === undefined ? game.start(seatIds(seats), plan.seed) : load(game, anchor)
  const heard: Fact[] = []
  const pending = new Map<string, Note[]>()
  const tape = keep
    ? recorder(game, start, { props: plan.props, checkpointInterval, ...(authority !== undefined && { authority }) })
    : undefined
  const confirmations: { readonly tick: number; readonly facts: readonly Fact[] }[] = []

  const line = sessionTimeline(game, start, {
    ...(authority !== undefined && { authority }),
    maxPrediction: window,
    ...(retain !== undefined && { retain }),
    hashInterval: checkpointInterval,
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

  /**
   * Run the policies of every confirmed tick that carried events, then submit what they answered. Only the authority
   * does. A client also knows who the authority is, and a policy that ran on every machine would act once per player.
   */
  const settled = Effect.suspend<void, E, R>(() => {
    const due = confirmations.splice(0)
    if (role !== "authority" || policies.length === 0 || due.length === 0 || authority === undefined) return Effect.void
    return Effect.forEach(due, ({ tick, facts }) =>
      Effect.forEach(facts, fact =>
        Effect.forEach(
          policies.filter(policy => policy.scene === fact.scene && policy.tag === fact.tag),
          policy => Effect.map(policy.run({ tick, key: fact.key, event: fact.body }), answers => {
            for (const answer of answers) {
              const to = pathOf(line.predicted, answer.scene, answer.key)
              if (to === undefined) continue // The scene is gone, so the result has nowhere to land.
              queue(authority).push({ to, tag: answer.message._tag, body: answer.message })
            }
          }), { discard: true }), { discard: true }), { discard: true })
  })

  return {
    plan,
    program: game,
    line,
    get state() { return line.predicted },
    get confirmed() { return line.confirmed },
    progress: line.progress,
    heard: heard as readonly Fact[],
    drain: () => heard.splice(0, heard.length),
    send(player, scene, message, key) {
      const to = pathOf(line.predicted, scene, key)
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
    tick(frames = {}) {
      return Effect.suspend<State, TickFailed | E, R>(() => {
        if (plan.frozen) return Effect.succeed(line.predicted)
        const next = line.progress().predicted + 1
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
        return Effect.as(settled, line.predicted)
      })
    },
    confirm(through) {
      return Effect.suspend<State, TickFailed | E, R>(() => {
        try {
          line.settle(through)
        } catch (cause) {
          return cause instanceof TickFailed ? Effect.fail(cause) : Effect.fail(new TickFailed({ tick: through, cause }))
        }
        return Effect.as(settled, line.confirmed)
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
    readonly resume?: string
    readonly props?: Model
    readonly key?: string | number
  }
): Child<AnyLogic> {
  if (compiledOf(logic.contract)?.tier !== "simulation") throw new TypeError("A session runs a Scene.simulation")
  const seats = options.seats ?? 1
  // A room may open its match before anyone has come, and admit every member as they arrive.
  if (!Number.isSafeInteger(seats) || seats < (mode === "online" ? 0 : 1)) {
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
      resume: options.resume,
      props: options.props ?? {},
      key: options.key === undefined ? undefined : String(options.key)
    }
  })
}
