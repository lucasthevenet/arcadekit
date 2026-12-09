/**
 * What a test of a lobby does to a game's app: issues each peer's action as
 * a host applies it, by name and from that peer, and asks the lobby to let a
 * peer in. It makes no lobby: a program makes one, since a save names its
 * singleton, and a test file makes its own.
 */
import { App, Seed, Test } from "arcadekit";
import type { Action } from "arcadekit";
import { Effect, Exit, Schema } from "effect";

import { Lobby, Session } from "../src/index.ts";
import { failure } from "./hosts.ts";

/** An app that applies what a peer issued, by name and from that peer. */
export interface Applying<X> {
  readonly dispatchByName: (
    name: string,
    payload: unknown,
    from?: string
  ) => Effect.Effect<unknown, X>;
}

/** A game with a lobby, from its first tick, with nobody in it. */
export const begun = <
  S extends App.Systems,
  H extends App.Handlers,
  P extends App.Plugins,
>(
  game: App.Game<S, H, P>
) =>
  Effect.gen(function* () {
    const test = yield* Test.make(game).pipe(Seed.withSeed(1));
    yield* test.step();
    return test;
  });

/** How what `name`'s peer issued ended, applied as a host applies it. */
const sent = <X, N extends string, P, E>(
  app: Applying<X>,
  name: string,
  action: Action.Action<N, P, E>,
  ...payload: NoInfer<Action.PayloadArgument<P>>
) =>
  Effect.flatMap(
    Effect.orDie(Schema.encodeUnknownEffect(action.codec)(payload[0])),
    (json) => Effect.exit(app.dispatchByName(action.name, json, name))
  );

/** What `name`'s peer issues, which the game takes. */
export const issue = <X, N extends string, P, E>(
  app: Applying<X>,
  name: string,
  action: Action.Action<N, P, E>,
  ...payload: NoInfer<Action.PayloadArgument<P>>
) =>
  Effect.flatMap(sent(app, name, action, ...payload), (exit) =>
    Exit.isSuccess(exit) ? Effect.void : Effect.die(failure(exit))
  );

/** Why the lobby refused what `name`'s peer issued, or how it ended otherwise. */
export const refused = <X, N extends string, P, E>(
  app: Applying<X>,
  name: string,
  action: Action.Action<N, P, E>,
  ...payload: NoInfer<Action.PayloadArgument<P>>
) =>
  Effect.map(sent(app, name, action, ...payload), (exit) => {
    const error = failure(exit);
    return Schema.is(Lobby.Refused)(error) ? error.reason : exit;
  });

/** Each of `names` comes into the game, as its host issues it. */
export const come = <X>(app: Applying<X>, ...names: readonly string[]) =>
  Effect.forEach(names, (name) => issue(app, name, Session.Joined), {
    discard: true,
  });

/** `name` goes from the game, as its host issues it. */
export const go = <X>(app: Applying<X>, name: string, vanished = false) =>
  issue(app, name, Session.Left, { vanished });

/** Each player gives the part it is given, with the lobby's `Part`. */
export const give = <X>(
  app: Applying<X>,
  part: Action.Action<
    "arcadekit/Lobby.Part",
    { readonly part: number },
    Lobby.Refused
  >,
  parts: Readonly<Record<string, number>>
) =>
  Effect.forEach(
    Object.entries(parts),
    ([name, given]) => issue(app, name, part, { part: given }),
    { discard: true }
  );

/** What a lobby's `admit` says of `peer`, which asks to come in to `app`'s game. */
export const asks = <E, HU>(
  admit: (
    asking: Session.Asking<undefined, NoInfer<E>, NoInfer<HU>>
  ) => Effect.Effect<void, Lobby.Refused>,
  app: App.App<E, HU>,
  peer: string,
  watch = false
) =>
  Effect.map(
    Effect.exit(admit({ peer, hello: undefined, watch, app })),
    (exit) => {
      const error = failure(exit);
      return Schema.is(Lobby.Refused)(error) ? error.reason : "in";
    }
  );
