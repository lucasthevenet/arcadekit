import * as Data from "effect/Data"

export class Failure extends Data.TaggedError("ReplicationFailure")<{
  readonly reason: "protocol" | "malformed" | "projection" | "limit"
  readonly cause?: unknown
}> {}

export function attempt<A>(reason: Failure["reason"], f: () => A): A {
  try { return f() }
  catch (cause) { throw cause instanceof Failure ? cause : new Failure({ reason, cause }) }
}
