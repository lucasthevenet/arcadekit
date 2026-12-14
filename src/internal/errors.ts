import * as Data from "effect/Data"

export class Closed extends Data.TaggedError("Closed") {}
export class Lagged extends Data.TaggedError("Lagged")<{
  readonly tick: number
  readonly index: number
}> {}
export class InvalidAction extends Data.TaggedError("InvalidAction")<{ readonly cause: unknown }> {}
export class InvalidCheckpoint extends Data.TaggedError("InvalidCheckpoint")<{ readonly cause: unknown }> {}
export class InvariantViolation extends Data.TaggedError("InvariantViolation")<{
  readonly scene: string
  readonly tick: number
  readonly rule: string
}> {
  override get message() {
    return `${this.scene} failed ${this.rule} at tick ${this.tick}`
  }
}
