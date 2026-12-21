import * as Data from "effect/Data"
import * as Deferred from "effect/Deferred"
import * as Effect from "effect/Effect"
import type * as Scope from "effect/Scope"
import * as Semaphore from "effect/Semaphore"
import * as Player from "../Player.js"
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

/** A server-side capability. The public member id alone cannot attach a connection. */
export interface Reservation<P extends string> extends Player.Ref {
  readonly id: Player.Id
  readonly player: P
}

export interface Seats<P extends string> {
  readonly players: readonly P[]
  readonly claim: (player?: P) => Effect.Effect<Reservation<P>, ClaimRejected | Closed, Scope.Scope>
}

/** A match-local reservation with a bound connection handler. */
export interface Member<P extends string> extends Reservation<P> {
  readonly serve: (connection: Transport.Connection) => Effect.Effect<void, PeerError | Closed>
}

interface Admission<P extends string> {
  reservation: Reservation<P>
  readonly local: boolean
  readonly id: Player.Id
  readonly slot: number
  readonly player: P
  attachment?: {
    readonly revoked: Deferred.Deferred<void>
    readonly ready: Deferred.Deferred<void>
    readonly done: Deferred.Deferred<void>
  }
  absentAfter?: number
}

/** All changes to the directory use the same permit as simulation and confirmation. */
export function directory<P extends string>(labels: readonly P[]) {
  const gate = Semaphore.makeUnsafe(1)
  let current: object | undefined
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
    if (entry.attachment) Deferred.doneUnsafe(entry.attachment.revoked, Effect.void)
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

  function reserve(player?: P, match?: object, check?: Effect.Effect<boolean, Closed>) {
    return Effect.acquireRelease(
      gate.withPermit(Effect.gen(function*() {
        if (stopped || (match && match !== current)) return yield* Effect.fail(new Closed())
        const slot = player === undefined ? labels.findIndex((_, i) => !entries.has(i)) : labels.indexOf(player)
        if (slot < 0) return yield* Effect.fail(new ClaimRejected({ reason: player === undefined ? "full" : "unknown" }))
        if (entries.has(slot)) return yield* Effect.fail(new ClaimRejected({ reason: "occupied" }))
        if (check && (yield* check) !== true) return yield* Effect.fail(new ClaimRejected({ reason: "denied" }))
        const reservation = Object.freeze({ id: Player.Id.make(randomId()), player: labels[slot]!, slot })
        const entry: Admission<P> = { ...reservation, reservation, local: !!match }
        entries.set(slot, entry)
        set(slot, { slot, member: entry.id, present: false })
        return entry
      })),
      entry => Effect.flatten(gate.withPermit(Effect.sync(() => release(entry))))
    )
  }

  function claims<D extends Scene.Spec>(
    host: Multiplayer.Host<D, P, unknown>, match: object,
    connect: (player: P, connection: Transport.Connection, active: () => boolean) => Effect.Effect<void, PeerError>
  ) {
    function serve(entry: Admission<P>, connection: Transport.Connection) {
      const { slot, player, id } = entry
      const active = () => current === match && entries.get(slot) === entry
      return Effect.acquireUseRelease(
        gate.withPermit(Effect.gen(function*() {
          if (!active()) return yield* Effect.fail(new Closed())
          if (entry.attachment) return yield* Effect.fail(new PlayerUnavailable({ player, reason: "connected" }))
          const attachment = { revoked: Deferred.makeUnsafe<void>(), ready: Deferred.makeUnsafe<void>(), done: Deferred.makeUnsafe<void>() }
          entry.attachment = attachment
          if (entry.absentAfter === undefined) set(slot, { slot, member: id, present: true })
          return attachment
        })).pipe(Effect.onError(() => connection.close)),
        attachment => Effect.raceFirst(Deferred.await(attachment.revoked), Effect.gen(function*() {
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

    return {
      claim: (options: ClaimOptions<D, P> = {}) => Effect.map(
        reserve(options.player, match, options.when && host.read(state => options.when!(state.confirmed))),
        (entry): Member<P> => {
          const member = Object.freeze({
            ...entry.reservation, serve: (connection: Transport.Connection) => serve(entry, connection)
          })
          entry.reservation = member
          return member
        }
      ),
      serve: (seat: Reservation<P>, connection: Transport.Connection) => Effect.suspend(() => {
        const entry = entries.get(seat.slot)
        return entry && entry.reservation === seat
          ? serve(entry, connection)
          : Effect.andThen(connection.close, Effect.fail(new Closed()))
      })
    }
  }

  // Reservations made in a lobby survive the host. Host-local admissions end with the match.
  function detach(match: object) {
    if (current !== match) return []
    current = undefined
    return Array.from(entries.values(), entry => {
      if (entry.local) return release(entry)
      delete entry.absentAfter
      if (!entry.attachment) return Effect.void
      set(entry.slot, { slot: entry.slot, member: entry.id, present: false })
      Deferred.doneUnsafe(entry.attachment.revoked, Effect.void)
      return Deferred.await(entry.attachment.done)
    })
  }
  const attach = gate.withPermit(Effect.suspend(() => {
    if (current || stopped) return Effect.fail(new TypeError("Seats are closed or already hosting a match"))
    current = {}
    return Effect.succeed(current)
  }))
  const close = gate.withPermit(Effect.sync(() => {
    stopped = true
    return Array.from(entries.values(), release)
  })).pipe(Effect.flatMap(waits => Effect.all(waits, { discard: true })))
  const seats: Seats<P> = Object.freeze({
    players: labels,
    claim: (player?: P) => Effect.map(reserve(player), entry => entry.reservation)
  })
  return { seats, gate, attach, detach, claims, confirm, sample: () => roster, close }
}

const directories = new WeakMap<object, ReturnType<typeof directory<string>>>()

export function lookup<P extends string>(seats: Seats<P>) {
  const found = directories.get(seats)
  if (!found) throw new TypeError("Expected Seats.make")
  return found as unknown as ReturnType<typeof directory<P>>
}

/** Allocate a scoped set of unique seat labels before starting a match. */
export function make<const P extends string>(players: readonly P[]): Effect.Effect<Seats<P>, never, Scope.Scope> {
  return Effect.map(Effect.acquireRelease(Effect.sync(() => {
    if (!players.length || players.some(p => !p.trim()) || new Set(players).size !== players.length) {
      throw new TypeError("Expected a nonempty list of unique seats")
    }
    const value = directory(Object.freeze([...players]))
    directories.set(value.seats, value as unknown as ReturnType<typeof directory<string>>)
    return value
  }), value => value.close), value => value.seats)
}
