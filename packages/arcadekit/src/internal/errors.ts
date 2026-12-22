import * as Data from "effect/Data"

/** A renderer could not open its surface: the machine has no WebGPU, or a canvas handed out no context. */
export class Unavailable extends Data.TaggedError("RendererUnavailable")<{
  readonly backend: string
  readonly cause: unknown
}> {
  override get message() { return `Unable to initialize ${this.backend}` }
}

export class InvalidCheckpoint extends Data.TaggedError("InvalidCheckpoint")<{ readonly cause: unknown }> {
  override get message() {
    return `InvalidCheckpoint: ${this.cause instanceof Error ? this.cause.message : String(this.cause)}`
  }
}
export class InvariantViolation extends Data.TaggedError("InvariantViolation")<{
  readonly scene: string
  readonly tick: number
  readonly rule: string
}> {
  override get message() {
    return `${this.scene} failed ${this.rule} at tick ${this.tick}`
  }
}

/** A handler returned a model, or a parent selected props, that the scene's own schema refuses. */
export class InvalidState extends Data.TaggedError("InvalidState")<{
  readonly scene: string
  readonly tick: number
  readonly part: "model" | "props"
  readonly cause: unknown
}> {
  override get message() {
    const why = this.cause instanceof Error ? this.cause.message : String(this.cause)
    return `${this.scene} has invalid ${this.part} at tick ${this.tick}: ${why}`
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

/** The policies of a session fell further behind than its queue holds. */
export class PolicyBusy extends Data.TaggedError("PolicyBusy") {}

/** A rule of a scene threw during a tick. */
export class TickFailed extends Data.TaggedError("TickFailed")<{
  readonly tick: number
  readonly cause: unknown
}> {}
