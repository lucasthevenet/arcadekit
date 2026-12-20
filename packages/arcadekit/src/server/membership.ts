import * as Data from "effect/Data"
import * as Deferred from "effect/Deferred"
import * as Effect from "effect/Effect"
import type * as Semaphore from "effect/Semaphore"
import type * as Player from "../Player.js"
import type * as Scene from "../Scene.js"
import { Closed } from "../internal/errors.js"
import { randomId } from "../internal/randomId.js"
import type * as Multiplayer from "../multiplayer/Multiplayer.js"
import type * as Transport from "../transport/Transport.js"
import type { PeerError } from "./ServerHost.js"

export interface ClaimOptions<D extends Scene.Spec, P extends string> {
  readonly player?: P
  /** Checked atomically with the reservation against the latest confirmed state. */
  readonly when?: (confirmed: Scene.State<D>) => boolean
}

export class ClaimRejected extends Data.TaggedError("ClaimRejected")<{
  readonly reason: "full" | "occupied" | "unknown" | "denied"
}> {}

export class PlayerUnavailable extends Data.TaggedError("PlayerUnavailable")<{
  readonly player: string
  readonly reason: "unknown" | "connected"
}> {}

/** Server-only admission. The connection lifetime can be shorter than the membership scope. */
export interface Member<P extends string> extends Player.Ref {
  readonly id: string
  readonly player: P
  readonly serve: (connection: Transport.Connection) => Effect.Effect<void, PeerError | Closed>
}

interface Admission<P extends string> {
  readonly id: string
  readonly slot: number
  readonly player: P
  readonly revoked: Deferred.Deferred<void>
  attachment?: {
    readonly ready: Deferred.Deferred<void>
    readonly done: Deferred.Deferred<void>
  }
  absentAfter?: number
}

/** All changes to the directory use the same permit as simulation and confirmation. */
export function directory<P extends string>(labels: readonly P[]) {
  const entries = new Map<number, Admission<P>>()
  let roster: readonly Player.Status[] = labels.map((_, slot) => ({ slot, member: null, present: false }))
  let stopped = false

  function set(slot: number, status: Player.Status) {
    const next = roster.slice()
    next[slot] = Object.freeze(status)
    roster = Object.freeze(next)
  }

  function release(entry: Admission<P>) {
    if (entries.get(entry.slot) !== entry) return Effect.void
    entries.delete(entry.slot)
    set(entry.slot, { slot: entry.slot, member: null, present: false })
    Deferred.doneUnsafe(entry.revoked, Effect.void)
    return entry.attachment ? Deferred.await(entry.attachment.done) : Effect.void
  }

  function confirm(state: { readonly tick: number; readonly players: readonly Player.Status[] }) {
    for (const entry of entries.values()) {
      const { slot, id, attachment } = entry
      if (attachment && Deferred.isDoneUnsafe(attachment.ready)) continue
      const status = state.players[slot]!
      if (status.member !== id) continue
      if (entry.absentAfter !== undefined) {
        if (state.tick > entry.absentAfter && !status.present) {
          delete entry.absentAfter
          if (attachment) set(slot, { slot, member: id, present: true })
        }
      } else if (attachment && status.present) Deferred.doneUnsafe(attachment.ready, Effect.void)
    }
  }

  function claims<D extends Scene.Spec>(
    host: Multiplayer.Host<D, P, unknown>, gate: Semaphore.Semaphore,
    connect: (player: P, connection: Transport.Connection, active: () => boolean) => Effect.Effect<void, PeerError>
  ) {
    function serve(entry: Admission<P>, connection: Transport.Connection) {
      const { slot, player, id } = entry
      const active = () => entries.get(slot) === entry
      return Effect.acquireUseRelease(
        gate.withPermit(Effect.gen(function*() {
          if (!active()) return yield* Effect.fail(new Closed())
          if (entry.attachment) return yield* Effect.fail(new PlayerUnavailable({ player, reason: "connected" }))
          const attachment = { ready: Deferred.makeUnsafe<void>(), done: Deferred.makeUnsafe<void>() }
          entry.attachment = attachment
          if (entry.absentAfter === undefined) set(slot, { slot, member: id, present: true })
          return attachment
        })).pipe(Effect.onError(() => connection.close)),
        attachment => Effect.raceFirst(Deferred.await(entry.revoked), Effect.gen(function*() {
          yield* Deferred.await(attachment.ready)
          if (!active()) return yield* Effect.fail(new Closed())
          return yield* connect(player, connection, active)
        })),
        attachment => Effect.gen(function*() {
          yield* gate.withPermit(Effect.gen(function*() {
            if (!active() || entry.attachment !== attachment) return
            entry.absentAfter = yield* host.read(s => s.predicted.tick).pipe(Effect.orElseSucceed(() => 0))
            set(slot, { slot, member: id, present: false })
          }))
          yield* connection.close
        }).pipe(Effect.ensuring(Effect.sync(() => {
          if (entry.attachment === attachment) delete entry.attachment
          Deferred.doneUnsafe(attachment.done, Effect.void)
        })))
      )
    }

    return (options: ClaimOptions<D, P> = {}) => Effect.map(Effect.acquireRelease(
      gate.withPermit(Effect.gen(function*() {
        if (stopped) return yield* Effect.fail(new Closed())
        const state = yield* host.read(s => s.confirmed)
        const slot = options.player === undefined ? labels.findIndex((_, i) => !entries.has(i)) : labels.indexOf(options.player)
        if (slot < 0) return yield* Effect.fail(new ClaimRejected({ reason: options.player === undefined ? "full" : "unknown" }))
        if (entries.has(slot)) return yield* Effect.fail(new ClaimRejected({ reason: "occupied" }))
        if (options.when && options.when(state) !== true) return yield* Effect.fail(new ClaimRejected({ reason: "denied" }))
        const entry: Admission<P> = { id: randomId(), player: labels[slot]!, slot, revoked: Deferred.makeUnsafe() }
        entries.set(slot, entry)
        set(slot, { slot, member: entry.id, present: false })
        return entry
      })),
      entry => Effect.flatten(gate.withPermit(Effect.sync(() => release(entry))))
    ), (entry): Member<P> => Object.freeze({
      slot: entry.slot, id: entry.id, player: entry.player,
      serve: (connection: Transport.Connection) => serve(entry, connection)
    }))
  }

  return {
    claims, confirm, sample: () => roster,
    stop() {
      stopped = true
      return Array.from(entries.values(), release)
    }
  }
}
