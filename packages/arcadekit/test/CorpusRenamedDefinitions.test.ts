import { describe, expect, it } from "@effect/vitest";
import { Effect, Schema } from "effect";

import { kept } from "../../../tooling/build/saves.ts";
import { readSnapshot } from "../src/Ecs/index.ts";
import { Action, Event, Input, Migrate, Save, State } from "../src/index.ts";
import { Kit } from "./kitGame.ts";

const Pinged = Event.define(
  "kit/Pinged",
  Schema.Struct({ tick: Schema.Int })
).pipe(Migrate.was("kit/Ping"));
const Stage = State.define("kit/Stage", ["title", "playing"]).pipe(
  Migrate.was("kit/Phase")
);
// The one action the kit's saves hold queued is the kit's own, renamed here
// only to carry it.
const Reported = Action.define("kit/Reported").pipe(
  Migrate.was(Input.Report.name)
);

const RENAMED: Readonly<Record<string, string>> = {
  "kit/Ping": Pinged.name,
  "kit/Phase": Stage.name,
  [Input.Report.name]: Reported.name,
};

/** What a save's world holds that is named for an event, an action or a state of the kit's game. */
const heldIn = (world: Uint8Array, names: readonly string[]) => {
  const contents = readSnapshot(world);
  const named = <A extends { readonly name: string }>(each: readonly A[]) =>
    each.filter(({ name }) => names.includes(name));
  const stored = (store: string) =>
    contents.stores.find(({ name }) => name === store)?.data;
  return {
    waiting: named(stored(Event.STORE) as readonly { name: string }[]),
    queued: named(
      (stored(Action.INTAKE) as { queued: readonly { name: string }[] }).queued
    ),
    states: contents.singletons
      .filter(({ component }) => names.includes(component))
      .map(({ columns }) => columns),
    scoped: contents.tables
      .filter(({ components }) =>
        components.some((name) =>
          names.some((state) => name.startsWith(`${state}.Scoped.`))
        )
      )
      .map(({ entities }) => entities),
  };
};

describe("each save of the kit's game that a build wrote, into a game that renamed an event, an action and a state with `Migrate.was`", () => {
  for (const { name, bytes } of kept(new URL("saves/", import.meta.url))) {
    it.effect(`${name} loads with each renamed, what it carries kept`, () =>
      Effect.gen(function* () {
        const save = yield* Save.decode(bytes);
        const fitted = yield* Save.fit(Kit, save);
        expect(
          fitted.changes.filter(
            ({ _tag }) =>
              _tag === "StateRenamed" ||
              _tag === "EventRenamed" ||
              _tag === "ActionRenamed"
          )
        ).toEqual([
          { _tag: "StateRenamed", from: "kit/Phase", to: Stage.name },
          { _tag: "EventRenamed", from: "kit/Ping", to: Pinged.name },
          {
            _tag: "ActionRenamed",
            from: Input.Report.name,
            to: Reported.name,
          },
        ]);
        const before = heldIn(save.world, Object.keys(RENAMED));
        const after = heldIn(fitted.save.world, Object.values(RENAMED));
        expect(before.waiting).toHaveLength(1);
        expect(before.queued.length).toBeGreaterThan(0);
        expect(before.states).toHaveLength(1);
        expect(before.scoped).toHaveLength(1);
        expect(after).toEqual({
          ...before,
          waiting: before.waiting.map((each) => ({
            ...each,
            name: RENAMED[each.name],
          })),
          queued: before.queued.map((each) => ({
            ...each,
            name: RENAMED[each.name],
          })),
        });
        expect(heldIn(fitted.save.world, Object.keys(RENAMED))).toEqual({
          waiting: [],
          queued: [],
          states: [],
          scoped: [],
        });
      })
    );
  }
});
