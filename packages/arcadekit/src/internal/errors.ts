import * as Data from "effect/Data"

/** What an error says. A failed schema is no `Error`, and cannot be turned into text either. */
const whyOf = (cause: unknown) =>
  typeof cause === "object" && cause !== null && "message" in cause ? String(cause.message) : String(cause)

/** A renderer could not open its surface: the machine has no WebGPU, or a canvas handed out no context. */
export class Unavailable extends Data.TaggedError("RendererUnavailable")<{
  readonly backend: string
  readonly cause: unknown
}> {
  override get message() {
    const why = this.cause instanceof Error ? this.cause.message : typeof this.cause === "string" ? this.cause : ""
    return `Unable to initialize ${this.backend}${why && `: ${why}`}`
  }
}

export class InvalidCheckpoint extends Data.TaggedError("InvalidCheckpoint")<{ readonly cause: unknown }> {
  override get message() {
    return `InvalidCheckpoint: ${whyOf(this.cause)}`
  }
}

/** A world with physics ran without a solver. */
export class MissingEngine extends Data.TaggedError("MissingEngine")<{
  readonly dimension: 2 | 3
}> {
  override get message() {
    const { dimension: n } = this
    return `Physics${n}D.Engine is missing. Make this call inside a program that is given its layer, such as Jolt${n}D.layer from "@arcadekit/jolt/${n}d"`
  }
}

/** A session predicted further ahead of its last confirmed tick than its window allows. */
export class WindowExceeded extends Data.TaggedError("WindowExceeded")<{
  readonly tick: number
  readonly confirmed: number
  readonly maxPrediction: number
}> {}

/** Two peers of one session computed different states for the same tick. */
export class Desync extends Data.TaggedError("Desync")<{
  readonly tick: number
  readonly expected: string
  readonly actual: string
}> {}

/** Why a machine may not be in a match. */
export type Refusal = "full" | "denied" | "version" | "game" | "closed" | "checkpoint" | "geometry"

/**
 * The room said no, or this machine cannot play what the room plays. A `Session.Transport` fails with it to say why, and
 * the link of the match is `refused` then.
 */
export class Refused extends Data.TaggedError("Refused")<{
  readonly reason: Refusal
  /** The same for a developer, such as which version was expected. */
  readonly detail?: string
}> {
  override get message() {
    return this.detail ?? `The match refused this machine: ${this.reason}`
  }
}

/** The policies of a session fell further behind than its queue holds. */
export class PolicyBusy extends Data.TaggedError("PolicyBusy") {}

/** Somebody asked for what their player may not know. */
export class Unseen extends Data.TaggedError("Unknown") {
  override get message() {
    return "The player of this page may not know this"
  }
}
export const unknown = new Unseen()

/** The code of a game failed during a tick. */
export class TickFailed extends Data.TaggedError("TickFailed")<{
  readonly tick: number
  readonly cause: unknown
}> {
  constructor(fields: { readonly tick: number; readonly cause: unknown }) {
    super(fields)
    // Its own stack would only name the session, and a test runner shows the code that the first line of a stack names.
    const stack = fields.cause instanceof Error ? fields.cause.stack ?? "" : "", lines = stack.indexOf("\n    at ")
    if (lines >= 0) this.stack = `${this.name}: ${this.message}${stack.slice(lines)}`
  }
  /** One line. The cause says the rest. */
  override get message() {
    return `Tick ${this.tick} failed: ${whyOf(this.cause).split("\n", 1)[0]}`
  }
}

/** The code of a node failed: its `make`, or something it does on an event. */
export class NodeFailed extends Data.TaggedError("NodeFailed")<{
  /** Where the node is in the tree, such as `Match/Red/Turret`. */
  readonly node: string
  readonly cause: unknown
}> {
  override get message() {
    return `${this.node}: ${whyOf(this.cause)}`
  }
}

/** The `make` of a node read or changed something outside of that node, where it can find something else the next time. */
export class NodeStateError extends Data.TaggedError("NodeStateError")<{
  /** Where the node is that was being made. */
  readonly node: string
  /** Where the other node is. */
  readonly other: string
  readonly message: string
}> {}
