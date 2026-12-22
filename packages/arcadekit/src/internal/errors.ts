import * as Data from "effect/Data"

export class Closed extends Data.TaggedError("Closed") {}
export class Lagged extends Data.TaggedError("Lagged")<{
  readonly tick: number
  readonly index: number
}> {}
export class InvalidMessage extends Data.TaggedError("InvalidMessage")<{ readonly cause: unknown }> {}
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

export class InputFull extends Data.TaggedError("InputFull") {}
export class PolicyBusy extends Data.TaggedError("PolicyBusy") {}
export class TickFailed extends Data.TaggedError("TickFailed")<{
  readonly tick: number
  readonly cause: unknown
}> {}
