import * as Data from "effect/Data"

export class InvalidPacket extends Data.TaggedError("InvalidPacket")<{ readonly cause: unknown }> {}
export class WindowExceeded extends Data.TaggedError("WindowExceeded")<{
  readonly tick: number
  readonly confirmed: number
  readonly maxPrediction: number
}> {}
export class Conflict extends Data.TaggedError("Conflict")<{
  readonly tick: number
  readonly player?: string
}> {}
export class Desync extends Data.TaggedError("Desync")<{
  readonly tick: number
  readonly expected: string
  readonly actual: string
}> {}
export class NothingToConfirm extends Data.TaggedError("NothingToConfirm") {}
/** A command's deadline passed before the authority could apply it. `tick` is the last tick it could have used. */
export class Expired extends Data.TaggedError("Expired")<{
  readonly id: number
  readonly tick: number
}> {}
