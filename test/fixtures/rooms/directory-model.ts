import * as Data from "effect/Data"
import type * as Effect from "effect/Effect"
import type * as Scope from "effect/Scope"
import type * as Stream from "effect/Stream"
import type { Session, Tick } from "arcadekit"
import type { SessionHost } from "arcadekit/server"
import type { Transport } from "arcadekit/transport"
import type { SessionAuth } from "arcadekit/rooms"
import type { Closed } from "./views.ts"

export class Failure extends Data.TaggedError("RoomFailure")<{
  readonly reason: "closed" | "invalid" | "missing" | "capacity" | "occupied" | "forbidden" | "full" |
    "invitation" | "resume" | "stale" | "started" | "notReady" | "notPlaying" | "busy"
}> {}

export interface Options<T extends string, Proof, A, R, E = never, HR = never> {
  readonly authenticate: SessionAuth.Verify<Proof, A, R>
  /** One entry per member of the match, in seat order. Several seats can share a team. */
  readonly teams: readonly T[]
  readonly maxRooms?: number
  readonly maxSpectators?: number
  readonly maxInvites?: number
  readonly inviteMs?: number
  readonly graceMs?: number
  /** What the match is hosted with. The room names the match after itself, so `match` is not one of these. */
  readonly server: Omit<SessionHost.Options<E, HR> & Tick.Options, "match" | "maxPlayers">
}

/** A seat of the match, by its place in the roster, or a watcher with no seat at all. */
export type Role<T extends string> =
  | { readonly role: "player"; readonly seat: number; readonly team: T }
  | { readonly role: "spectator" }

export type Participant<T extends string> = Role<T> & {
  readonly id: string
  readonly name: string
  readonly ready: boolean
  /** Null while connected, otherwise the deadline for recovering this membership. */
  readonly reservedUntil: number | null
}

export interface View<T extends string> {
  readonly id: string
  readonly pool: string
  readonly visibility: "public" | "private"
  readonly owner: string
  readonly phase: "lobby" | "playing"
  readonly canStart: boolean
  readonly members: readonly Participant<T>[]
}

export interface Search<T extends string> {
  readonly team?: T
  readonly pool?: string
}

export type Invitation<T extends string> =
  | { readonly role?: "player"; readonly team?: T }
  | { readonly role: "spectator" }

export interface Member<T extends string, E> {
  readonly id: string
  readonly room: string
  /** Deliver only to the authenticated member. Rotates after every successful reconnect. */
  readonly resumeToken: string
  readonly read: Effect.Effect<View<T>, Failure>
  readonly changes: Stream.Stream<View<T>, Closed>
  readonly setTeam: (team: T) => Effect.Effect<void, Failure>
  readonly setReady: (ready: boolean) => Effect.Effect<void, Failure>
  readonly invite: (options?: Invitation<T>) => Effect.Effect<string, Failure>
  readonly revoke: (code: string) => Effect.Effect<boolean, Failure>
  readonly start: Effect.Effect<void, Failure>
  /** Run a single gameplay connection. Its end reserves this seat for the reconnect window. */
  readonly serve: (connection: Transport.Connection) => Effect.Effect<void, Failure | Transport.Failure>
  readonly disconnect: Effect.Effect<void>
  readonly leave: Effect.Effect<void>
  readonly awaitEnd: Effect.Effect<void, E | Transport.Failure | Session.TickFailed>
}

/** A search result contains no names, player IDs, assignments or reservation details. */
export interface Listing {
  readonly id: string
  readonly pool: string
  readonly phase: "lobby" | "playing"
  readonly occupied: number
  readonly capacity: number
}

export interface Directory<Proof, T extends string, A, E> {
  readonly list: Effect.Effect<readonly Listing[], Failure>
  /** With `alone` it starts without the players who are missing. The game plays for them. */
  readonly create: (proof: Proof, options?: Search<T> & { readonly visibility?: "public" | "private"; readonly alone?: boolean }) =>
    Admission<T, A, E>
  readonly matchmake: (proof: Proof, search?: Search<T>) => Admission<T, A, E>
  readonly join: (proof: Proof, room: string, team?: T) => Admission<T, A, E>
  readonly spectate: (proof: Proof, room: string) => Admission<T, A, E>
  readonly accept: (proof: Proof, code: string) => Admission<T, A, E>
  readonly reconnect: (proof: Proof, resumeToken: string) => Admission<T, A, E>
  /** Server-side administration. Members can leave their own seat. */
  readonly close: (room: string) => Effect.Effect<void, Failure>
}

type Admission<T extends string, A, E> = Effect.Effect<Member<T, E>, A | Failure, Scope.Scope>
