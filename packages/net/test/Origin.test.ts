import { describe, expect, it } from "@effect/vitest";
import { Effect, Exit } from "effect";

import { thrown } from "../../arcadekit/test/checks.ts";
import { Tip, moves, purseOf } from "../../arcadekit/test/coinGame.ts";
import { catchUp, network, round, withPeers } from "./peers.ts";
import type { Peer } from "./peers.ts";

describe("who issued an action, in a session", () => {
  it.effect(
    "is the peer that issued it, on every peer, whoever's payload it was",
    () =>
      Effect.gen(function* () {
        for (const ahead of [undefined, 8]) {
          yield* withPeers(
            ["ada", "grace"],
            ahead === undefined ? {} : { ahead },
            (peers) =>
              Effect.gen(function* () {
                const net = network(6, { min: 0, max: 4 });
                const [ada, grace] = peers as [Peer, Peer];
                yield* ada.app.enqueue(Tip, { amount: 2 });
                yield* grace.app.enqueue(Tip, { amount: 5 });
                yield* grace.app.enqueue(Tip, { amount: 1 });
                for (let i = 0; i < 30; i++) {
                  yield* round(peers, net);
                }
                yield* catchUp(peers, net);
                for (const peer of peers) {
                  expect(purseOf(peer.world)).toEqual({ ada: 2, grace: 6 });
                  expect(
                    moves(peer.app.actionLog).map((entry) => [
                      entry.from,
                      (entry.payload as { amount: number }).amount,
                    ])
                  ).toEqual([
                    ["ada", 2],
                    ["grace", 5],
                    ["grace", 1],
                  ]);
                }
                expect(ada.world.hash()).toBe(grace.world.hash());
              })
          );
        }
      })
  );

  it.effect("is the peer whose key it was", () =>
    withPeers(["ada", "grace"], { delay: 1 }, (peers) =>
      Effect.gen(function* () {
        const net = network(1, { min: 0, max: 0 });
        const [ada, grace] = peers as [Peer, Peer];
        grace.source.tap("Space");
        for (let i = 0; i < 6; i++) {
          yield* round(peers, net);
        }
        yield* catchUp(peers, net);
        expect(moves(ada.app.actionLog)).toEqual([
          {
            tick: expect.any(Number),
            name: "ls/Fire",
            payload: {},
            from: "grace",
            queued: true,
          },
        ]);
        expect(ada.app.actionLog).toEqual(grace.app.actionLog);
      })
    )
  );

  it.effect("is not for a peer to say of what it issues itself", () =>
    withPeers(["ada", "grace"], {}, (peers) =>
      Effect.gen(function* () {
        const [ada] = peers as [Peer];
        expect(
          yield* thrown(
            // @ts-expect-error a session's app takes no issuer
            ada.app.enqueueByName("ls/Tip", { amount: 1 }, "grace")
          )
        ).toThrow(
          /was given who issued it, "grace", on an app that a session has taken over.*nobody speaks for another/u
        );
        // With no name it is this peer's, as any action it enqueues is.
        yield* ada.app.enqueueByName("ls/Tip", { amount: 1 });
        yield* ada.session.tick();
        expect(
          ada.session.outgoing().flatMap((message) => message.actions)
        ).toEqual([{ name: "ls/Tip", payload: { amount: 1 } }]);
      })
    )
  );

  it.effect("goes by the name a message says it is from", () =>
    withPeers(["ada", "grace"], { delay: 0 }, (peers) =>
      Effect.gen(function* () {
        const [ada] = peers as [Peer];
        // Who a message is from is the transport's to vouch for: the session
        // takes its word.
        ada.session.receive({
          from: "grace",
          tick: 0,
          actions: [{ name: "ls/Tip", payload: { amount: 7 } }],
        });
        expect(yield* Effect.exit(ada.session.tick())).toEqual(
          Exit.succeed(true)
        );
        expect(purseOf(ada.world)).toEqual({ ada: 0, grace: 7 });
      })
    )
  );
});
