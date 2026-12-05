import { describe, expect, it } from "@effect/vitest";
import { Assets, Seed, World } from "arcadekit";
import { Effect, Layer } from "effect";

import {
  LevelGame,
  buildsOf,
  levelFiles,
  quiet,
  settle,
} from "../../arcadekit/test/levels.ts";
import { Session } from "../src/index.ts";

describe("levels as data", () => {
  it.effect(
    "reaches every peer of a session from whichever loaded it, when the first peer by name could not",
    () =>
      Effect.gen(function* () {
        const peer = (
          me: string,
          others: readonly string[],
          given: Readonly<Record<string, string>>
        ) =>
          Session.make(LevelGame, { me, others, hz: 1 }).pipe(
            Seed.withSeed(1),
            Effect.provide(
              Layer.merge(Assets.layer(Assets.makeMemory(given)), quiet)
            )
          );
        // The first peer by name has none of the files.
        const peers = [
          yield* peer("ada", ["edsger", "grace"], {}),
          yield* peer("edsger", ["ada", "grace"], levelFiles),
          yield* peer("grace", ["ada", "edsger"], levelFiles),
        ];
        for (let turn = 0; turn < 8; turn++) {
          for (const peer of peers) {
            yield* peer.frame(1);
          }
          yield* Effect.promise(settle);
          for (const peer of peers) {
            yield* peer.tick();
          }
          for (const from of peers) {
            for (const message of from.outgoing()) {
              for (const to of peers) {
                if (to !== from) {
                  to.receive(message);
                }
              }
            }
          }
        }
        const hashes = [];
        for (const peer of peers) {
          expect(peer.app.time.tick).toBeGreaterThan(2);
          expect(yield* buildsOf(peer.app)).toBe(1);
          hashes.push((yield* peer.app.read(World)).hash());
        }
        expect(new Set(hashes).size).toBe(1);
      })
  );
});
