/**
 * A scene contract is its own address. Logic names the contracts it `uses`, then reads them,
 * sends to them and listens to them by contract. The tree only decides who is alive, who can
 * be named, and who captures input.
 */
import type { Effect, Schema } from "effect"
import type { Command, Event, Message, Player, Subscription, Tick } from "./unchanged.ts"
import type * as Input from "./Input.ts"
import type * as Session from "./Session.ts"

type Codec = Schema.ConstraintCodec<unknown, unknown>

// ── Contract ────────────────────────────────────────────────────────────────

export interface Spec {
  readonly name: string
  /** Presentation state of this machine: never simulated, recorded, rolled back or sent. */
  readonly local?: true
  /** Many instances, addressed by this key. A `Player.Id` key also makes the player its owner. */
  readonly key?: Codec
  readonly props?: Codec
  readonly model?: Codec
  readonly messages?: readonly Message.Any[]
  readonly events?: readonly Event.Any[]
  readonly input?: Input.Group
  /** Makes this scene the root of a simulation: one clock, one checkpoint, one recording. */
  readonly clock?: Tick.Fixed
}

/** The contract of a simulation. */
export type Root = Shared & { readonly clock: Tick.Fixed }

/** What `uses` lists: `Course` when it must be there, `Countdown.optional` when it may not be. */
export interface Ref<out D extends Spec = Spec> { readonly spec: D }
export interface Optional<out D extends Spec = Spec> { readonly maybe: D }
/** One instance of a keyed scene, such as `Boat.at(player)`. */
export interface Address<out D extends Spec = Spec> { readonly scene: Ref<D>; readonly key: unknown }

export interface Contract<D extends Spec> extends Ref<D> {
  readonly at: Keyed<D> extends true ? (key: Key<D>) => Address<D> : never
  readonly optional: Optional<D>
  /** Supply the rules. Everything after the contract is an implementation detail other scenes cannot see. */
  logic<const U extends Uses<D> = readonly [], const P extends Program<D, U> = Program<D, U>>(
    program: { readonly uses?: U } & P & Exact<D, U, P> & Closed<D, U, P>
  ): Logic<D, U, Names<P>, Needs<D, U, P>>
}

export declare function define<const S extends Spec>(
  spec: S & { readonly [K in Exclude<keyof S, keyof Spec>]: never }
): Contract<S>

// ── Logic ───────────────────────────────────────────────────────────────────

/** `Has` names the children it declares. `R` is what it still needs: services, and scenes in scope. */
export interface Logic<D extends Spec, U extends readonly Use[] = readonly Use[], Has extends string = string, out R = unknown>
  extends Ref<D> {
  readonly "~uses": U
  readonly "~has": Has
  readonly "~R": R
  /** Declare an instance: its key (if keyed), its props, its options. */
  of<S = never>(...args: Args<D, Options<D, S>>): Child<D, R | NoInfer<S>>
}

export interface Child<out D extends Spec = Spec, out R = unknown> { readonly child: D; readonly "~R": R }

export type Options<D extends Spec, S> = {
  /** Keep the instance and draw it, but give it no ticks, input or messages. */
  readonly hold?: boolean
} & (D extends Root ? {
  /** Join a simulation driven elsewhere. Omit it to simulate here with this machine's seats. */
  readonly session?: Effect.Effect<Session.Session<D>, unknown, S> | undefined
} : {})

/** A scene that must be in scope: an ancestor, or a child of an ancestor. No Layer provides it. */
export interface InScope<out Name extends string> { readonly "~arcadekit/InScope": Name }

export interface Program<D extends Spec, U extends readonly Use[]> {
  /** The instances that live while this list names them. Evaluated at every commit. Props are live. */
  readonly children?: (state: State<D> & { readonly players: readonly Player.Id[] }) =>
    readonly [] | readonly (ChildOf<D> | false | null | undefined | readonly ChildOf<D>[])[]
  /** Controls withheld from every scene outside this one's subtree. `true` is a modal. */
  readonly captures?: Captures | ((state: State<D>) => Captures)
  /** Runs once per press of a button this scene lists in `input`. */
  readonly press?: { readonly [K in Buttons<D>]?: ($: Turn<D, U> & Sender) => Outcome<D> }
  readonly step?: ($: Turn<D, U>) => Outcome<D>
  /** Events of the scenes in `uses`, by scene name, from every instance in scope. */
  readonly on?: {
    readonly [S in Used<U> as S["name"]]?: {
      readonly [E in Emits<S> as E["tag"]]?: ($: Turn<D, U>, event: E["Type"], from: Key<S>) => Outcome<D>
    }
  }
  readonly subscriptions?: (state: State<D>) => readonly (Subscription.Subscription<Sent<D>, unknown> | false | undefined)[]
  readonly invariants?: Readonly<Record<string, (model: Model<D>) => boolean>>
  readonly init?: ($: Birth<D>) => Model<D>
  readonly update?: { readonly [M in Handled<D> as M["tag"]]:
    ($: Turn<D, U> & (M extends { source: "player" } ? Sender : {}), message: M["Type"]) => Outcome<D> }
}

type Captures = boolean | readonly (Input.Control | Input.Group)[]

export interface State<D extends Spec> {
  readonly key: Key<D>
  readonly props: Props<D>
  readonly model: Model<D>
}

/** The player who pressed the button or submitted the message. */
interface Sender { readonly player: Player.Id }

interface Birth<D extends Spec> {
  readonly key: Key<D>
  readonly props: Props<D>
  readonly players: readonly Player.Id[]
  readonly random: () => number
}

/** One handler call. Your own `model` is current. Every other scene is read as of the last commit. */
export interface Turn<D extends Spec, U extends readonly Use[]> extends State<D>, Step<D, U>, Reads<U> {
  /** The owner's controls. In a scene no player owns, all seats combined. */
  readonly input: Controls<D>
  readonly inputOf: (player: Player.Id) => Controls<D>
  readonly players: readonly Player.Id[]
  readonly tick: number
  readonly dt: number
  readonly random: () => number
  readonly after: (key: string, ticks: number, message: Sent<D>) => void
  readonly cancel: (key: string) => void
}

export interface Reads<U extends readonly Use[]> {
  /** `Course` is its model. `Boat.at(id)` is that model or undefined. `Boat` is every boat by key. */
  readonly read: <T extends Target<U>>(scene: T) => Observed<U, T>
}

export interface Step<D extends Spec, U extends readonly Use[], out R = never> {
  readonly set: (model: Model<D>) => Step<D, U, R>
  readonly evolve: (patch: { readonly [K in keyof Model<D>]?: Model<D>[K] | ((value: Model<D>[K]) => Model<D>[K]) }) => Step<D, U, R>
  /** Tell whoever listens. */
  readonly emit: (...events: readonly Fact<D>[]) => Step<D, U, R>
  /** Tell one scene, one instance, or every instance of a keyed scene. */
  readonly send: <T extends Target<U>>(to: T, message: Accepts<D, SpecOf<T>>) => Step<D, U, R>
  readonly run: <R2 = never>(command: Command.Request<Sent<D> | void, never, R2>) => Step<D, U, R | R2>
  readonly "~R": R
}

type Outcome<D extends Spec> = Model<D> | Step<D, readonly Use[], unknown> | AnyStep
interface AnyStep { readonly "~R": unknown; readonly set: (model: never) => unknown }

// ── Derived types ───────────────────────────────────────────────────────────

type Type<S> = S extends { readonly Type: infer A } ? A : never
type Empty = Readonly<Record<string, never>>
export type Keyed<D> = D extends { key: Codec } ? true : false
export type Key<D> = D extends { key: infer K } ? Type<K> : undefined
export type Props<D> = D extends { props: infer P } ? Type<P> : Empty
export type Model<D> = D extends { model: infer M } ? Type<M> : Empty
type Handled<D> = D extends { messages: readonly (infer M extends Message.Any)[] } ? M : never
type Emits<D> = (D extends { events: readonly (infer E extends Event.Any)[] } ? E : never)
  | (D extends { clock: Tick.Fixed } ? typeof Session.Ended : never)
export type Fact<D> = D extends { events: readonly (infer E extends Event.Any)[] } ? E["Type"] : never
export type Sent<D> = Exclude<Handled<D>, { readonly source: "engine" }>["Type"]
/** The only messages that may enter a simulation from outside it. */
export type Authorized<D> = Extract<Handled<D>, { readonly source: "player" }>["Type"]
export type Accepts<From, To> = From extends { local: true } ? To extends { local: true } ? Sent<To> : Authorized<To> : Sent<To>
export type Controls<D> = D extends { input: infer I extends Input.Group } ? { readonly [K in keyof I]: Input.Value<I[K]> } : Empty
type Buttons<D> = D extends { input: infer I } ? { [K in keyof I]: I[K] extends Input.Button ? K : never }[keyof I] : never

type Shared = Spec & { readonly local?: never }
export type Use = Ref | Optional
/** A simulation can only name simulation scenes. */
type Uses<D> = D extends { local: true } ? readonly Use[] : readonly (Ref<Shared> | Optional<Shared>)[]
export type SpecOf<T> = T extends Ref<infer D> ? D : T extends Optional<infer D> ? D : T extends Address<infer D> ? D : never
export type Used<U extends readonly Use[]> = SpecOf<U[number]>
export type Target<U extends readonly Use[]> = Used<U> extends infer D ? D extends Spec ? Ref<D> | Address<D> : never : never
export type Observed<U extends readonly Use[], T> =
  T extends Address<infer D> ? Model<D> | undefined
  : T extends Ref<infer D> ? D extends { key: Codec } ? ReadonlyMap<Key<D>, Model<D>>
    : Model<D> | (Optional<D> extends U[number] ? undefined : never)
  : never

export type Args<D, O> = [
  ...(Keyed<D> extends true ? [key: Key<D>] : []),
  ...(D extends { props: Codec } ? [props: Props<D>, options?: O] : [props?: Empty, options?: O])
]

/** A simulation declares simulation scenes. A local scene declares local scenes and simulation roots. */
type ChildOf<D> = D extends { local: true }
  ? Child<Spec & { readonly local: true }> | Child<Root>
  : Child<Shared>

// ── What a program provides and still needs ─────────────────────────────────

type Results<P> = P extends { children: (...args: never[]) => infer C } ? C : readonly []
type Declared<E> = E extends Child<infer D> ? D["name"] : E extends readonly Child<infer D>[] ? D["name"] : never
type Always<E> = [E] extends [Child<infer D>] ? D["name"] : never
type Present<C> = C extends readonly unknown[] ? { [I in keyof C]: Always<C[I]> }[number] : never
type Missing<C, N> = C extends readonly unknown[] ? N extends Present<C> ? never : N : never
type Possible<C> = C extends readonly unknown[] ? Declared<C[number]> : never
/** `Course` if every branch declares it unconditionally, and `Course?` if any branch may. */
type Names<P> = `${Possible<Results<P>>}?` | Exclude<Possible<Results<P>>, Missing<Results<P>, Possible<Results<P>>>>

type Need<E> = E extends Optional<infer D> ? InScope<`${D["name"]}?`>
  : E extends Ref<infer D> ? InScope<Keyed<D> extends true ? `${D["name"]}?` : D["name"]> : never
type RequiredBy<T> = T extends { readonly "~R": infer R } ? R : never
type Handlers<T> = T extends (...args: never[]) => infer O ? RequiredBy<O> : never
type Each<T> = { [K in keyof T]: Handlers<T[K]> }[keyof T]
type Services<P> =
  | (P extends { step: infer H } ? Handlers<H> : never)
  | (P extends { press: infer H } ? Each<H> : never)
  | (P extends { update: infer H } ? Each<H> : never)
  | (P extends { on: infer S } ? { [K in keyof S]: Each<S[K]> }[keyof S] : never)
  | (P extends { subscriptions: (...a: never[]) => readonly (Subscription.Subscription<unknown, infer R> | false | undefined)[] } ? R : never)
type FromChildren<C> = C extends readonly unknown[]
  ? { [I in keyof C]: C[I] extends readonly (infer E)[] ? RequiredBy<E> : RequiredBy<C[I]> }[number] : never

/** The bindings scene is always in scope for local scenes. */
export type Discharge<R, N extends string> = R extends InScope<infer M> ? M extends N | "Bindings" ? never : R : R
export type Unmet<R> = R extends InScope<infer N> ? N : never
type Needs<D extends Spec, U extends readonly Use[], P> =
  Discharge<Need<U[number]> | Services<P> | FromChildren<Results<P>>, D["name"] | `${D["name"]}?` | Names<P>>

/** Reported on the program when a simulation root names something outside itself. */
export interface NotInScope<Name extends string> { readonly "~not in scope": Name }
/** A root has nothing above it, so nothing may be missing. */
export type Mountable<R> = [Unmet<R>] extends [never] ? unknown : NotInScope<Unmet<R>>
type Closed<D extends Spec, U extends readonly Use[], P> = [D, P] extends [Root, { children: unknown }]
  ? Mountable<Needs<D, U, P>> : unknown

type Only<T, K extends PropertyKey> = { readonly [N in Exclude<keyof T, K>]: never }
type Exact<D extends Spec, U extends readonly Use[], P> = Only<P, keyof Program<D, U> | "uses">
  & (P extends { on: infer O } ? { readonly on: Only<O, Used<U>["name"]> & {
      readonly [S in keyof O]: Only<O[S], Emits<Extract<Used<U>, { readonly name: S }>>["tag"]>
    } } : unknown)
  & (P extends { press: infer H } ? { readonly press: Only<H, Buttons<D>> } : unknown)
  & (P extends { update: infer H } ? { readonly update: Only<H, Handled<D>["tag"]> } : unknown)
  & (D extends { model: Codec } ? { readonly init: unknown } : unknown)
  & ([Handled<D>] extends [never] ? unknown : { readonly update: unknown })
