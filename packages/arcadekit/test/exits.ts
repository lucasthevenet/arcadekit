/**
 * What a game can call that returns an `Exit`, as the compiler finds it from
 * what a package's entries give, for a test that lists it. A game calls a
 * module's function, then a method of what that returns, then a method of
 * what that returns, as in `Relay.make().connect().receive(data)`.
 */
import type { Effect, Exit, Schema } from "effect";

/** What an Effect or an Exit succeeds with, and anything else as it is. */
type Given<R> = R extends Effect.Effect<infer A, unknown, unknown> ? A : R;

/** As many calls as a game chains: `Relay.make().connect().receive`. */
type Calls = readonly [unknown, unknown, unknown];

/**
 * The calls from `V` that return an `Exit`, each named from `Path` as a game
 * writes it: `Relay.make().connect` is `connect` of what `Relay.make()`
 * returns, `(yield* Save.Store).get` is `get` of the service, and
 * `View.mount((x) => x.send)` is `send` of what `View.mount` passes the
 * function it is given. A call, a service and an element each take one of
 * the calls `Left`. It goes into the methods of what a call returns or a
 * service gives. It skips their data, and a member that may be missing, which
 * is a game's to give. It stops at a schema, bytes and `Others`, whose
 * methods are another library's.
 */
type Exits<
  V,
  Path extends string,
  Left extends readonly unknown[],
  Others,
> = V extends Schema.Top | ArrayBufferView | ArrayBufferLike | Others
  ? never
  : Left extends readonly [unknown, ...infer Rest extends readonly unknown[]]
    ? V extends (...args: infer Args) => infer R
      ? | (R extends Exit.Exit<unknown, unknown> ? Path : never)
        | Exits<Given<R>, `${Path}()`, Rest, Others>
        | (Left extends Calls ? Handed<Args, Path, Others> : never)
      : V extends Effect.Effect<infer A, unknown, unknown>
        ? Exits<A, `(yield* ${Path})`, Rest, Others>
        : V extends readonly (infer Item)[]
          ? Exits<Item, `${Path}[number]`, Rest, Others>
          : V extends object
            ? {
                [K in keyof V & string]-?: V[K] extends
                  | ((...args: never) => unknown)
                  | Effect.Effect<unknown, unknown, unknown>
                  ? Exits<V[K], `${Path}.${K}`, Left, Others>
                  : never;
              }[keyof V & string]
            : never
    : never;

/** The calls that return an `Exit` on what a function of `Args` is passed. */
type Handed<Args extends readonly unknown[], Path extends string, Others> = {
  [I in keyof Args]-?: Args[I] extends (...given: infer Passed) => unknown
    ? {
        [
          J in keyof Passed
        ]-?: `${Path}((x) => ${Exits<Passed[J], "x", readonly [unknown], Others>})`;
      }[number]
    : never;
}[number];

/**
 * The calls that return an `Exit` from the modules `Entry` gives, by name, as
 * `Relay.join` or `Relay.make().connect`. `Others` is what a package hands out
 * of another library, such as Three.js's objects.
 */
export type ReturningExit<Entry, Others = never> = {
  [M in keyof Entry & string]-?: Exits<Entry[M], M, Calls, Others>;
}[keyof Entry & string];

/**
 * When an export returns an `Exit` and when an `Effect`, which every listed
 * call keeps. A generator yields an `Exit` as it yields an `Effect`.
 */
type Rule =
  "An export that can fail returns an `Effect`, or an `Exit` if called where no Effect runs, as by a wire's callback, a relay host, a page's button, or a synchronous save or load.";

/**
 * `"as listed"` when `Found` is `Listed`, and otherwise what one has that the
 * other lacks, each saying which, for a test to name it. A call that returns
 * an `Exit` and is not listed is told `Rule`.
 */
export type Unlisted<Found extends string, Listed extends string> = [
  Exclude<Found, Listed> | Exclude<Listed, Found>,
] extends [never]
  ? "as listed"
  : | `${Exclude<Found, Listed>} returns an Exit, and is not listed. ${Rule}`
    | `${Exclude<Listed, Found>} is listed, and returns no Exit`;
