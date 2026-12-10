/**
 * THROWAWAY PROTOTYPE of `View.protocol`: what a UI and a game share, with a
 * key. A scene lists the protocols its game speaks, and a bridge is made of
 * one.
 *
 *   const Play = Protocol.make("game/Play", { Hud, Ended, Start })
 *   const PlayUi = Protocol.bridge(Play)   // would be Bridge.make(Play)
 */
import type { Action } from "arcadekit";

import * as Bridge from "../../src/Bridge.ts";

/** A keyed record of views, events, signals and actions. */
export interface Protocol<Key extends string, P extends Bridge.Protocol> {
  readonly key: Key;
  readonly entries: P;
}

export type Any = Protocol<string, Bridge.Protocol>;

/** The key of a protocol. */
export type KeyOf<T> = T extends Protocol<infer Key, infer _P> ? Key : never;

/** The actions of a protocol, which a game that speaks it has a handler for. */
export type SendsOf<T> =
  T extends Protocol<infer _Key, infer P>
    ? Extract<P[keyof P], Action.Any>
    : never;

export const make = <const Key extends string, const P extends Bridge.Protocol>(
  key: Key,
  entries: P
): Protocol<Key, P> => ({ key, entries });

/** The Effect UI services of a protocol: stands for `Bridge.make(protocol)`. */
export const bridge = <
  const Key extends string,
  const P extends Bridge.Protocol,
>(
  protocol: Protocol<Key, P>
): Bridge.Bridge<Key, P> =>
  Bridge.make(protocol.key, protocol.entries as never) as Bridge.Bridge<Key, P>;
