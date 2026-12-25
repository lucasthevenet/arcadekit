/**
 * A simulation behind a session: the clock, the seed, the roster, the player frames and the checkpoint of one subtree.
 *
 * `Session.local` and `Session.online` are the values a local scene selects as a child. Both compile to the same
 * `Plan`, and `open` turns a plan into a running session. The local tier's commit calls it for a selected child and
 * `Session.run` for a headless one.
 */
import * as Cause from "effect/Cause"
import type * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import type * as Scope from "effect/Scope"
import type { Pressable } from "../../input/actions.js"
import { type Frame, neutral, raise } from "../../input/frame.js"
import type { Mapping } from "../../input/map.js"
import * as Policy from "../../Policy.js"
import { recorder, type Recording } from "../../replay/recording.js"
import { freeze } from "../data.js"
import { PolicyBusy, TickFailed } from "../errors.js"
import { Id as PlayerId } from "../../Player.js"
import { type AnyLogic, compiledOf, type Contract, encodeProps, recordOf, type Shape } from "./contract.js"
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
  /**
   * Stop the clock. A local session stops its own at once. Any other asks its room to pause the match for everybody,
   * and the host decides. Live.
   */
  readonly frozen: boolean
  /** Online only: the room this session joins. */
  readonly room: string | undefined
  /** Replica only: how far ahead of the newest view received this peer sends its frames. */
  readonly lead: number | undefined
  /** A checkpoint to start from instead of `init`, which is how a tree resumes a saved game. */
  readonly resume: string | undefined
  /** What the tree that selects the session makes of its frames before it submits them. Live. */
  readonly input: Mapping | undefined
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
/** How much may wait for its policies before the match stops instead of falling further behind. */
const policyLimit = 64

export interface OpenOptions<E = never, R = never> {
  /** Policies of this session. They run only when this machine is the authority. */
  readonly policies?: readonly Policy.Authority<E, R>[]
  /**
   * The name the authority goes by in the match. It may be a member that machine plays, and it need not be: a server
   * plays nobody. A host takes its room by default and a local session its first seat.
   */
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
  /** The predicted commit, which is what the player is shown. Local scenes read `confirmed` instead. */
  readonly state: State
  /** The newest commit whose whole past is known. */
  readonly confirmed: State
  readonly progress: () => Progress
  /** What scenes emitted in confirmed ticks, in tick order, each message once. A local scene hears exactly this. */
  readonly heard: readonly Fact[]
  /** What was confirmed since the previous call, handed out exactly once so the queue stays bounded. */
  readonly drain: () => readonly Fact[]
  /** Press a button, or make a choice, for a player on the next tick, as a click in a view does. */
  readonly press: (player: string, input: Pressable) => void
  /** Send a `Message.authority` to a scene on the next tick, as a policy does. Only the session's authority may. */
  readonly submit: <S extends Shape>(
    scene: Contract<S>, message: S["authorizes"], ...key: S["key"] extends undefined ? [] : [key: S["key"]]
  ) => void
  /** Take what was pressed for a player into a frame, for a host that sends its own frames instead of calling `tick`. */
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
  /**
   * Stop or start the clock of a local session, which is how a tree pauses a game only this machine plays. A match that
   * others share stands still when its host pauses it. Its clients ask for that with `SessionHost.Client.freeze`.
   */
  readonly freeze: (frozen: boolean) => void
  /**
   * One tick from this machine's frames. The policies of the ticks it confirms run in `home`, beside the ticks that
   * follow, and one that fails stops the next tick. Without a `home` this tick waits for them, which suits a test.
   */
  readonly tick: (frames?: Readonly<Record<string, Frame>>, home?: Scope.Scope) => Effect.Effect<State, TickFailed | E, R>
  /**
   * One beat of the authority's clock in which no tick runs, because the match is paused. It confirms the ticks that
   * have run just as `tick` does, and every beat counts towards the grace a late frame is given. What was pressed is
   * dropped.
   */
  readonly rest: (home?: Scope.Scope) => Effect.Effect<State, TickFailed | E, R>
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
  // Only a local session stops by itself. The clock of a match that others share is its host's.
  let frozen = plan.mode === "local" && plan.frozen
  /** Beats of the authority's clock since the last tick ran. */
  let rested = 0
  const anchor = options.checkpoint ?? plan.resume
  const start = anchor === undefined ? game.start(seatIds(seats), plan.seed) : load(game, anchor)
  const heard: Fact[] = []
  /** What was pressed for each member since the last tick. */
  const pressed = new Map<string, Pressable[]>()
  /** What the authority sends in its next frame. */
  let notes: readonly Note[] = []
  const tape = keep
    ? recorder(game, start, {
      props: () => encodeProps(child.logic, plan.props), checkpointInterval, ...(authority !== undefined && { authority })
    })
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
   * `Multiplayer` host predicted a player whose packet never came, so one silent peer cannot stop the match. While the
   * match rests the tail does not grow, so each beat counts in its place.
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
    return Math.max(through, Math.min(predicted, predicted - grace + rested))
  }

  /** One member's frame with what was pressed for it, and with what the authority sends when it is the authority. */
  const carried = (player: string, frame: Frame): Frame => {
    const full = raise(frame, ...pressed.get(player) ?? [])
    return player !== authority || notes.length === 0
      ? full
      : { ...full, messages: [...full.messages, ...notes] as Frame["messages"] }
  }

  const post = ({ scene, key, message, body }: Policy.Submission) => {
    const to = nodeAt(line.predicted, scene, key)?.path
    // A scene that is gone is told nothing.
    if (to !== undefined) notes = [...notes, { to, tag: message._tag, body }]
  }

  /** What a policy has still to handle, in tick order. One worker at a time takes them, so answers keep that order. */
  const waiting: { readonly tick: number; readonly fact: Fact; readonly policy: Policy.Authority<E, R> }[] = []
  let working = false
  let broken: Cause.Cause<E> | undefined

  const answer = Effect.gen(function*() {
    for (let next = waiting.shift(); next !== undefined; next = waiting.shift()) {
      const { tick, fact, policy } = next
      for (const submission of yield* policy.run({ tick, key: fact.key, message: fact.body })) post(submission)
    }
  }).pipe(Effect.ensuring(Effect.sync(() => { working = false })))

  /**
   * Run the policies of every confirmed tick in which a scene emitted, then submit what they answered. Only the authority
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

  const confirm = (through: number, home?: Scope.Scope) => Effect.suspend<State, TickFailed | E, R>(() => {
    const stop = blocked(through)
    if (stop) return stop
    try {
      line.settle(through)
    } catch (cause) {
      return cause instanceof TickFailed ? Effect.fail(cause) : Effect.fail(new TickFailed({ tick: through, cause }))
    }
    return Effect.as(settled(home), line.confirmed)
  })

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
    press(player, input) {
      pressed.set(player, [...pressed.get(player) ?? [], input])
    },
    submit(scene, message, ...key) {
      if (role !== "authority") throw new TypeError("Only the authority of a session sends it messages")
      post(Policy.submit(scene, message, ...key))
    },
    outgoing(player, frame) {
      const full = carried(player, frame)
      pressed.delete(player)
      if (player === authority) notes = []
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
          // What was pressed for a member another machine plays, and what an authority that plays nobody says, happens
          // in this tick too, beside whatever frame arrives for it. A client is told both, so it adds neither.
          if (role === "authority") {
            const others = new Set(pressed.keys())
            if (authority !== undefined && notes.length > 0) others.add(authority)
            for (const player of others) if (!mine.includes(player)) line.add(next, player, carried(player, neutral))
          }
          pressed.clear()
          notes = []
          if (local) line.settle(next)
          else {
            line.advance()
            rested = 0
            // The authority owes every peer a confirmation as soon as a tick's frames are all in.
            if (role === "authority") line.settle(complete())
          }
        } catch (cause) {
          return cause instanceof TickFailed ? Effect.fail(cause) : Effect.fail(new TickFailed({ tick: next, cause }))
        }
        return Effect.as(settled(home), line.predicted)
      })
    },
    rest: home => Effect.suspend(() => {
      rested++
      pressed.clear()
      return confirm(complete(), home)
    }),
    confirm,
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
    readonly input?: Mapping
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
      input: options.input,
      props: options.props ?? {},
      key: options.key === undefined ? undefined : String(options.key)
    }
  })
}
