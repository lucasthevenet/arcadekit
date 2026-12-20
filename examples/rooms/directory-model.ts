import * as Data from "effect/Data"
import type * as Effect from "effect/Effect"
import type * as Scope from "effect/Scope"
import type * as Stream from "effect/Stream"
import type { Scene, Session, Tick } from "arcadekit"
import type { Multiplayer } from "arcadekit/multiplayer"
import type { ServerHost } from "arcadekit/server"
import type { Transport } from "arcadekit/transport"
import type { SessionAuth } from "arcadekit/rooms"

export class Failure extends Data.TaggedError("RoomFailure")<{
  readonly reason: "closed" | "invalid" | "missing" | "capacity" | "occupied" | "forbidden" | "full" |
    "invitation" | "resume" | "stale" | "started" | "notReady" | "notPlaying" | "busy"
}> {}

export interface Options<P extends string, T extends string, Proof, A, R, D extends Scene.Spec = Scene.Spec> {
  readonly authenticate: SessionAuth.Verify<Proof, A, R>
  /** One entry per simulation player. Multiple slots can share a team. */
  readonly teams: Readonly<Record<P, T>>
  readonly maxRooms?: number
  readonly maxSpectators?: number
  readonly maxInvites?: number
  readonly inviteMs?: number
  readonly graceMs?: number
  readonly server?: Omit<ServerHost.Options<D, P> & Tick.Options, "match" | "maxSpectators">
}

export type Role<P extends string, T extends string> =
  | { readonly role: "player"; readonly player: P; readonly team: T }
  | { readonly role: "spectator" }

export type Participant<P extends string, T extends string> = Role<P, T> & {
  readonly id: string
  readonly name: string
  readonly ready: boolean
  /** Null while connected, otherwise the deadline for recovering this membership. */
  readonly reservedUntil: number | null
}

export interface View<P extends string, T extends string> {
  readonly id: string
  readonly pool: string
  readonly visibility: "public" | "private"
  readonly owner: string
  readonly phase: "lobby" | "playing"
  readonly canStart: boolean
  readonly members: readonly Participant<P, T>[]
}

export interface Search<T extends string> {
  readonly team?: T
  readonly pool?: string
}

export type Invitation<T extends string> =
  | { readonly role?: "player"; readonly team?: T }
  | { readonly role: "spectator" }

export interface Member<P extends string, T extends string, E> {
  readonly id: string
  readonly room: string
  /** Deliver only to the authenticated member. Rotates after every successful reconnect. */
  readonly resumeToken: string
  readonly read: Effect.Effect<View<P, T>, Failure>
  readonly changes: Stream.Stream<View<P, T>, Session.Closed>
  readonly setTeam: (team: T) => Effect.Effect<void, Failure>
  readonly setReady: (ready: boolean) => Effect.Effect<void, Failure>
  readonly invite: (options?: Invitation<T>) => Effect.Effect<string, Failure>
  readonly revoke: (code: string) => Effect.Effect<boolean, Failure>
  readonly start: Effect.Effect<void, Failure | Multiplayer.InvalidPacket | Session.TickFailed>
  /** Run a single gameplay connection. Its end reserves this seat for the reconnect window. */
  readonly serve: (connection: Transport.Connection) => Effect.Effect<void, Failure | ServerHost.PeerError>
  readonly disconnect: Effect.Effect<void>
  readonly leave: Effect.Effect<void>
  readonly awaitEnd: Effect.Effect<void, E | ServerHost.AdvanceError>
}

/** A search result contains no names, player IDs, assignments or reservation details. */
export interface Listing {
  readonly id: string
  readonly pool: string
  readonly phase: "lobby" | "playing"
  readonly occupied: number
  readonly capacity: number
}

export interface Directory<Proof, P extends string, T extends string, A, E> {
  readonly list: Effect.Effect<readonly Listing[], Failure>
  readonly create: (proof: Proof, options?: Search<T> & { readonly visibility?: "public" | "private" }) =>
    Admission<P, T, A, E>
  readonly matchmake: (proof: Proof, search?: Search<T>) => Admission<P, T, A, E>
  readonly join: (proof: Proof, room: string, team?: T) => Admission<P, T, A, E>
  readonly spectate: (proof: Proof, room: string) => Admission<P, T, A, E>
  readonly accept: (proof: Proof, code: string) => Admission<P, T, A, E>
  readonly reconnect: (proof: Proof, resumeToken: string) => Admission<P, T, A, E>
  /** Server-side administration. Members can leave their own seat. */
  readonly close: (room: string) => Effect.Effect<void, Failure>
}

type Admission<P extends string, T extends string, A, E> =
  Effect.Effect<Member<P, T, E>, A | Failure, Scope.Scope>
