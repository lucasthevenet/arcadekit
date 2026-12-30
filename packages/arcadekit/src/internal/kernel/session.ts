/**
 * A game behind a session: its clock, seed, roster, player frames and checkpoint.
 *
 * `declare` makes a `Child`, which is data. `open` turns it into a running session, for a page, a room and a headless
 * `Session.run` alike.
 */
import * as Cause from "effect/Cause"
import type * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import type * as Schema from "effect/Schema"
import type * as Scope from "effect/Scope"
import type { Unknown } from "../../Known.js"
import type { Pressable } from "../../input/actions.js"
import type { Sent } from "../../Message.js"
import { type Act, type Frame, neutral, raise } from "../../input/frame.js"
import type * as Policy from "../../Policy.js"
import { recorder, type Recording } from "../../replay/recording.js"
import { freeze } from "../data.js"
import { jsonOf } from "../json.js"
import { PolicyBusy, TickFailed } from "../errors.js"
import { fresh } from "../secret.js"
import { join, probeOf, type Watchers } from "../watchers.js"
import { crowd, encodeProps, type Game, listed, type Shape } from "./game.js"
import type { Echo } from "../node/tree.js"
import { load, save } from "./checkpoint.js"
import { seating } from "./players.js"
import { program, type Program } from "./program.js"
import type { Fact, Note, Probe, Seat, State } from "./records.js"
import { type Progress, sessionTimeline, type Timeline } from "./timeline.js"

/** How a session runs, as data. */
export interface Plan {
  /** No machine but the authority runs a `"replica"`: its peers are sent a projection and never the game itself. */
  readonly mode: "local" | "online" | "replica"
  /** Stations of this machine that play. A room opens its match without any. */
  readonly seats: number
  /** Local only: which stations play, when they are not the first ones. */
  readonly stations?: readonly number[]
  /** Local only: the players there are at least. Nobody is at the controls of those without a station. */
  readonly fill: number
  /** What the match begins with. Without one it is 1, or a new secret for a game with secrets. */
  readonly seed: number | undefined
  /** Online only: the room this session joins. */
  readonly room: string | undefined
  /** What the person at this machine shows the room, as JSON. */
  readonly pass: Schema.Json | undefined
  /** Replica only: how far ahead of the newest view received this peer sends its frames. */
  readonly lead: number | undefined
  /** A checkpoint to start from. */
  readonly resume: string | undefined
  readonly props: unknown
}

/** A session that nothing runs yet. */
export interface Child<out S extends Shape = Shape, out R = unknown> {
  /** The game it runs, or the view of one that another machine runs. */
  readonly game: Game<S, R>
  readonly session: Plan
}

/** How far a prediction may run ahead of the confirmed tick when nobody says otherwise. */
export const defaultWindow = 12
/** How much may wait for its policies before the match stops instead of falling further behind. */
const policyLimit = 64

export interface OpenOptions<E = never, R = never> {
  /** Policies of this session. They run only when this machine is the authority. */
  readonly policies?: readonly Policy.Authority<E, R>[]
  /**
   * How many characters the authority can say in one tick, when a packet has to hold them. What does not fit waits for the
   * next tick.
   */
  readonly maxTold?: number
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
  /** Online authority only. Run a tick once it is settled, and not before, for a host that shows nobody what it predicts. */
  readonly waits?: boolean
  /**
   * How many confirmed ticks of input and how many fingerprints the timeline keeps, so a session of any length
   * holds bounded memory. Ten seconds at 60 Hz by default.
   */
  readonly retain?: number
  /** Seconds one tick stands for. A game that names its `rate` has its own, and refuses another one. */
  readonly dt?: number
  /** Hears of every confirmed tick once, in order. */
  readonly onConfirmed?: (state: State, facts: readonly Fact[]) => void
  /** Start from this checkpoint instead of from `init`, which is how a peer joins a match in progress. */
  readonly checkpoint?: string
}

export interface Running<E = never, R = never, out S extends Shape = Shape> {
  readonly plan: Plan
  readonly program: Program
  /** The rollback timeline. The wire and the host drive late frames and confirmations through it. */
  readonly line: Timeline
  /** Ask the root of the game something, as of the predicted commit. */
  readonly read: <A>(what: (root: S["root"]) => A | Effect.Effect<A, Unknown, any>) => A
  /** The predicted commit, which is what the player is shown. */
  readonly state: State<S["root"], S["model"]>
  /** The newest commit whose whole past is known. */
  readonly confirmed: State<S["root"], S["model"]>
  readonly progress: () => Progress
  /** What the game announced in confirmed ticks, in tick order, each message once. A page hears exactly this. */
  readonly heard: readonly Fact[]
  /** What was confirmed since the previous call, handed out exactly once so the queue stays bounded. */
  readonly drain: () => readonly Fact[]
  /**
   * What the signals of the game said: in the ticks confirmed since the last call, and in those still predicted. Nothing
   * is kept before the first call, so a session nobody listens to holds none of it.
   */
  readonly echoes: () => { readonly sure: readonly Echo[]; readonly guessed: readonly Echo[] }
  /** Press a button for a player on the next tick, as a click in a view does. */
  readonly press: (player: string, input: Pressable) => void
  /** Send a `Message.player` for a player on the next tick, as a click in a view does. */
  tell(player: string, message: S["plays"] & Sent): void
  /** Tell the game a `Message.authority` on the next tick, as a policy does. Only the session's authority may. */
  submit(message: S["heard"]): void
  /** Take what was pressed and told for a player into a frame, for a host that sends its own frames instead of calling `tick`. */
  readonly outgoing: (player: string, frame: Frame) => Frame
  /**
   * Say which seats play in a local session, or how many. One that is added admits a player, and the player of one that
   * is taken out leaves for good. Of the players that `fill` keeps, a seat takes over one as it stands, and gives it back.
   */
  readonly seat: (seats: number | readonly number[]) => void
  /** Local only: the seats that play, and whom. It is the same list until that changes. */
  readonly stations: readonly Seat[]
  /**
   * Watch every tick this session runs, rollbacks included, until the function it returns is called. `open` is asked
   * once before each tick and answers with the probe for it, so a tool also learns where one tick ends and the next
   * begins. Several tools can watch at once, and each hears everything. While nobody watches, a tick costs one call and
   * allocates nothing more than it always did.
   */
  readonly watch: (open: () => Probe | undefined) => () => void
  /**
   * Stop or start the clock of a local session, which is how a page pauses a game only this machine plays. A match that
   * others share stands still when its room pauses it, and its clients ask for that.
   */
  readonly freeze: (frozen: boolean) => void
  /**
   * One tick from this machine's frames. The policies of the ticks it confirms run in `home`, beside the ticks that
   * follow, and one that fails stops the next tick. Without a `home` this tick waits for them, which suits a test.
   */
  readonly tick: (
    frames?: Readonly<Record<string, Frame>>, home?: Scope.Scope
  ) => Effect.Effect<State<S["root"], S["model"]>, TickFailed | E, R>
  /**
   * One beat of the authority's clock in which no tick runs, because the match is paused. It confirms the ticks that
   * have run just as `tick` does, and every beat counts towards the grace a late frame is given. What was pressed is
   * dropped.
   */
  readonly rest: (home?: Scope.Scope) => Effect.Effect<State<S["root"], S["model"]>, TickFailed | E, R>
  /** Declare every frame up to a tick final. A host calls this when the authority says so. */
  readonly confirm: (through: number, home?: Scope.Scope) => Effect.Effect<State<S["root"], S["model"]>, TickFailed | E, R>
  readonly checkpoint: () => string
  /** The recording so far, or `undefined` when this session does not record. */
  readonly recording: () => Recording | undefined
}

/**
 * Run a session plan. Construction is synchronous, because a simulation starts no effects; only `tick` is an Effect,
 * and only because a policy may be. `services` are those of the program that opens it, which hold its physics solver.
 */
export function open<E = never, R = never, S extends Shape = Shape>(
  child: Child<S>, services: Context.Context<never>, options: OpenOptions<E, R> = {}
): Running<E, R, S> {
  const plan = child.session
  if (plan.mode === "replica") throw new TypeError("A replicated session runs on its authority alone")
  const { policies = [], record: keep = false, checkpointInterval = 60, maxPrediction, maxTold = Infinity, retain, dt } = options
  const window = maxPrediction ?? defaultWindow
  const grace = options.confirmationDelay ?? Math.max(1, Math.floor(window / 2))
  if (!Number.isSafeInteger(grace) || grace < 1 || grace > window) {
    throw new RangeError("Expected a grace between one tick and the prediction window")
  }
  const role = plan.mode === "local" ? "authority" : options.role ?? "client"
  const game = program(child.game, { services, props: plan.props, ...(dt !== undefined && { dt }) })

  const numbered = (seats: number | readonly number[]) =>
    typeof seats === "number" ? Array.from({ length: seats }, (_, seat) => seat) : [...new Set(seats)].toSorted((a, b) => a - b)
  // Only a local session stops by itself. The clock of a match that others share is its host's.
  let frozen = false
  /** Beats of the authority's clock since the last tick ran. */
  let rested = 0
  const anchor = options.checkpoint ?? plan.resume
  const opened = seating(plan.stations ?? numbered(plan.seats), plan.fill)
  if (plan.mode === "local") crowd(child.game, opened.players.length)
  const start = anchor === undefined ? game.start(opened.players, plan.seed ?? (game.compiled.secrets ? fresh() : 1)) : load(game, anchor)
  /** Everybody in a local session, and who of them is at which seat. */
  let table = anchor === undefined || plan.mode !== "local" ? opened : opened.resume(start.players)
  const heard: Fact[] = []
  let sure: Echo[] | undefined
  /** What was pressed and told for each member since the last tick. */
  const acted = new Map<string, Act[]>()
  /** What the authority says next, in this order. */
  let notes: readonly { readonly note: Note; readonly size: number }[] = []
  const tape = keep
    ? recorder(game, start, {
      props: () => encodeProps(game.compiled, plan.props), checkpointInterval
    })
    : undefined
  const confirmations: { readonly tick: number; readonly facts: readonly Fact[] }[] = []
  const watchers: Watchers<() => Probe | undefined> = new Map()

  const line = sessionTimeline(game, start, {
    watch: () => probeOf(watchers),
    maxPrediction: window,
    waits: options.waits === true,
    ...(retain !== undefined && { retain }),
    // A fingerprint costs a whole checkpoint, so a session with no peer to compare it with takes none. In a game with secrets
    // no peer has the whole match.
    hashInterval: plan.mode === "local" && options.role === undefined || game.compiled.secrets ? 0 : checkpointInterval,
    onConfirmed: confirmed => {
      heard.push(...confirmed.facts)
      sure?.push(...confirmed.state.game.echoes)
      tape?.add(confirmed)
      options.onConfirmed?.(confirmed.state, confirmed.facts)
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

  const act = (player: string, one: Act) => void acted.set(player, [...acted.get(player) ?? [], one])

  /** One member's frame with what was pressed and told for it. */
  const carried = (player: string, frame: Frame): Frame => raise(frame, ...acted.get(player) ?? [])

  /** The message goes into a tick as JSON, so every machine reads the same and the recording holds it. */
  const written = (message: { readonly _tag: string }) => {
    const declared = game.compiled.accepts.get(message._tag)
    if (!declared) throw new TypeError(`${game.name} does not list ${message._tag} in accepts`)
    const note: Note = freeze({ tag: message._tag, body: jsonOf(declared, "ignore").encode(message) })
    return { note, size: maxTold === Infinity ? 0 : JSON.stringify(note).length + 1 }
  }
  /** What goes into the next tick: as much as fits, and one message in any case. */
  const due = () => {
    let count = 0
    for (let size = 0; count < notes.length; count++) {
      size += notes[count]!.size
      if (count > 0 && size > maxTold) break
    }
    const now = notes.slice(0, count).map(({ note }) => note)
    notes = notes.slice(count)
    return now
  }

  /** What a policy has still to handle, in tick order. One worker at a time takes them, so answers keep that order. */
  const waiting: { readonly tick: number; readonly fact: Fact; readonly policy: Policy.Authority<E, R> }[] = []
  let working = false
  let broken: Cause.Cause<E> | undefined

  const answer = Effect.gen(function*() {
    for (let next = waiting.shift(); next !== undefined; next = waiting.shift()) {
      const { tick, fact, policy } = next
      for (const message of yield* policy.run({ tick, message: fact.message })) {
        const next = written(message)
        if (next.size > maxTold && policy.oversized) yield* policy.oversized(message, next.size, maxTold)
        else notes = [...notes, next]
      }
    }
  }).pipe(Effect.ensuring(Effect.sync(() => { working = false })))

  /**
   * Run the policies of every confirmed tick in which the game announced something, then submit what they answered. Only
   * the authority does, because a policy that ran on every machine would act once per player.
   */
  const settled = (home: Scope.Scope | undefined) => Effect.suspend<void, E, R>(() => {
    const due = confirmations.splice(0)
    if (role !== "authority") return Effect.void
    for (const { tick, facts } of due) {
      for (const fact of facts) {
        for (const policy of policies) {
          if (policy.game === game.name && policy.tag === fact.tag) waiting.push({ tick, fact, policy })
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
    read: what => line.predicted.game.read(what as never) as never,
    get state() { return line.predicted as State<S["root"], S["model"]> },
    get confirmed() { return line.confirmed as State<S["root"], S["model"]> },
    progress: line.progress,
    heard: heard as readonly Fact[],
    drain: () => heard.splice(0, heard.length),
    echoes() {
      const settled = sure ?? []
      sure = []
      return { sure: settled, guessed: line.tail.flatMap(({ game }) => game.echoes) }
    },
    press: act,
    tell(player, message) {
      listed(child.game, message)
      act(player, message)
    },
    submit(message) {
      if (role !== "authority") throw new TypeError("Only the authority of a session sends it messages")
      notes = [...notes, written(message)]
    },
    outgoing(player, frame) {
      const full = carried(player, frame)
      acted.delete(player)
      return full
    },
    seat(seats) {
      if (plan.mode !== "local") throw new TypeError("Only a local session owns its seat count")
      const playing = numbered(seats)
      if (typeof seats === "number") stationed(seats, plan.fill)
      crowd(child.game, playing.length)
      table = table.seat(playing)
    },
    get stations() { return table.stations },
    freeze(next) {
      if (plan.mode !== "local") throw new TypeError("Only a local session owns its clock")
      frozen = next
    },
    watch: open => join(watchers, open),
    tick(frames = {}, home) {
      return Effect.suspend<State, TickFailed | E, R>(() => {
        if (frozen) return Effect.succeed(line.predicted)
        const next = line.progress().predicted + 1
        const stop = blocked(next)
        if (stop) return stop
        const local = plan.mode === "local"
        // A local session owns its roster. Online, the authority enrols each tick through the timeline.
        const { players: seated } = table
        const mine = local ? seated.map(({ id }) => id) : Object.keys(frames)
        try {
          if (local) line.enroll(next, seated)
          // Whoever is not here does nothing, also when this machine has a station for them.
          const away = new Set(local ? seated.flatMap(({ id, here }) => here ? [] : [id]) : [])
          for (const player of mine) {
            line.submit(next, player, away.has(player) ? neutral : carried(player, frames[player] ?? neutral))
          }
          // What was pressed for a member another machine plays happens in this tick too, beside whatever frame arrives
          // for it, and so does what the authority says. A client is told both, so it adds neither.
          if (role === "authority") {
            for (const player of acted.keys()) if (!mine.includes(player)) line.add(next, player, carried(player, neutral))
            const told = due()
            if (told.length > 0) line.tell(next, told)
          }
          acted.clear()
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
      acted.clear()
      return confirm(complete(), home)
    }),
    confirm,
    checkpoint: () => save(game, line.confirmed),
    recording: () => tape?.snapshot()
  }
}

/** A match on this machine alone has somebody in it: a person at a seat, or a player that nobody controls. */
function stationed(seats: number, fill: number) {
  if (!Number.isSafeInteger(fill) || fill < 0) throw new RangeError("Expected `fill` to be a whole number of players")
  if (!Number.isSafeInteger(seats) || seats < (fill > 0 ? 0 : 1)) throw new RangeError("Expected at least one seat")
}

/** Say how a game is to run, on this machine alone or with others. A `"replica"` has no game, only the view of one. */
export function declare<S extends Shape, R>(game: Game<S, R>, mode: Plan["mode"], options: {
  readonly seats?: number
  readonly fill?: number
  readonly seed?: number
  readonly room?: string
  readonly pass?: Schema.Json
  readonly lead?: number
  readonly resume?: string
  readonly props?: unknown
}): Child<S, R> {
  const { seats = 1, fill = 0 } = options
  if (mode === "local") stationed(seats, fill)
  // A room may open its match before anyone has come, and admit every member as they arrive.
  else if (!Number.isSafeInteger(seats) || seats < 0) throw new RangeError("Expected at least one seat")
  // A replica has the view of a game and not the game.
  if (mode !== "replica") crowd(game, Math.max(seats, fill))
  return Object.freeze({
    game,
    session: freeze({
      mode, seats, fill, seed: options.seed, room: options.room, pass: options.pass, lead: options.lead,
      resume: options.resume, props: options.props ?? {}
    })
  })
}
