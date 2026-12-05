import { describe, expect, it } from "@effect/vitest";
import { App, Query, Save, Seed, World } from "arcadekit";
import { Effect } from "effect";
import { SecureRandom } from "effect/crypto";

import { keepWhenWriting, kept } from "../../../tooling/build/saves.ts";
import { Name, Pass, Rules, Standing, Strike } from "./game.ts";

const Duel = App.define({ plugins: [Rules] });

const SAVES = new URL("saves/", import.meta.url);
const saves = kept(SAVES);

const CHANGES_ON_LOAD: Readonly<Record<string, readonly Save.Change[]>> = {
  "0.7.0-2026-12-03.2.save": [],
  "0.7.0-2026-12-03.save": [],
  "0.7.0-2026-12-04.2.save": [],
  "0.7.0-2026-12-04.save": [],
  "0.7.0-2026-12-05.save": [],
};

const fighter = Effect.fnUntraced(function* (app: App.Any, name: string) {
  const world = yield* app.read(World);
  const found = (yield* app.read(Query.View(Standing)))
    .entities()
    .find((entity) => world.get(entity, Name)?.value === name);
  if (found === undefined) {
    return yield* Effect.die(`no fighter is named ${name}`);
  }
  return found;
});

const fixedTokens = (text: string) => {
  const bytes = new TextEncoder().encode(text);
  return SecureRandom.make((size) => {
    const out = new Uint8Array(size);
    for (let i = 0; i < size; i++) {
      out[i] = bytes[i % bytes.length]!;
    }
    return out;
  });
};

const played = Effect.gen(function* () {
  // The seed fixes the game, and a repeating SecureRandom fixes the token of
  // the save's id, so every run takes the same bytes.
  const app = yield* App.make(Duel).pipe(
    Seed.withSeed(1),
    Effect.provideService(SecureRandom.SecureRandom, fixedTokens("duel"))
  );
  const knight = yield* fighter(app, "Knight");
  const rogue = yield* fighter(app, "Rogue");
  yield* app.dispatch(Strike, { attacker: knight, target: rogue });
  yield* app.tick(1);
  yield* app.dispatch(Pass, { player: 1 });
  yield* app.tick(1);
  yield* app.dispatch(Strike, { attacker: rogue, target: knight });
  yield* app.enqueue(Pass, { player: 2 });
  return yield* Save.make(app);
});

describe("each save of the duel that a build wrote", () => {
  it("is listed with what a load of it changes", () => {
    expect(saves.map(({ name }) => name)).toEqual(
      Object.keys(CHANGES_ON_LOAD).toSorted()
    );
  });

  for (const { name, bytes } of saves) {
    it.effect(`${name} loads, fitted as it says, and plays on`, () =>
      Effect.gen(function* () {
        const save = yield* Save.decode(bytes);
        const fitted = yield* Save.fit(Duel, save);
        expect(fitted.changes).toEqual(CHANGES_ON_LOAD[name]);
        const app = yield* App.make(Duel, { save }).pipe(Seed.withSeed(0));
        for (let tick = 0; tick < 3; tick++) {
          yield* app.tick(1);
        }
        expect((yield* app.read(Query.View(Standing))).count()).toBe(2);
      })
    );
  }
});

it.effect(
  "a save of the duel as it is fits it with no change, and is the save `bun run saves` writes",
  () =>
    Effect.gen(function* () {
      const save = yield* played;
      const fitted = yield* Save.fit(Duel, save);
      expect(fitted.changes).toEqual([]);
      expect(fitted.save).toBe(save);
      const bytes = Save.encode(save);
      expect(yield* Save.decode(bytes)).toEqual(save);
      // Played again, the same bytes: a second run of `bun run saves` writes
      // nothing.
      expect(Save.encode(yield* played)).toEqual(bytes);
      keepWhenWriting(SAVES, bytes);
    })
);
