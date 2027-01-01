/** How long the two ends of a link wait for geometry that does not go on coming. */
import * as Effect from "effect/Effect"
import { Refused } from "../internal/errors.js"
import type * as Transport from "../transport/Transport.js"
import type { Packet } from "../transport/connection.js"

/** For how many seconds a machine may take nothing of what it lacks. */
export const patience = 20
/** How long a room may send nothing of what it said would come. */
const silence = "10 seconds"
const megabytes = (bytes: number) => (bytes / 1e6).toFixed(1)

/** A machine cannot be in the match, because it lacks geometry. */
export const without = (detail: string) => new Refused({ reason: "geometry", detail })

/** The next packet, on a machine that has so much of the geometry that it waits for. Nothing of it may be on its way. */
export const coming = (
  { receive }: Pick<Transport.Connection, "receive">, loading: { readonly got: number; readonly of: number } | undefined
): Effect.Effect<Packet, Transport.Failure | Refused> =>
  // The start of a match is one packet, however large, and nobody can see how much of that has come.
  !loading || loading.got === loading.of ? receive : Effect.timeoutOrElse(receive, {
    duration: silence, orElse: () => Effect.fail(without(`${megabytes(loading.got)} of ${megabytes(loading.of)} MB arrived`))
  })
