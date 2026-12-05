/**
 * A game of levels, each a file, which nothing in it names but by number, and
 * what its tests share: the files of its levels, and a driver's turns of it.
 */
import { Effect, Logger, Schema } from "effect";

import {
  Action,
  App,
  Assets,
  Commands,
  Component,
  Field,
  Plugin,
  Query,
  Seed,
  Singleton,
} from "../src/index.ts";

/** No logger: a test that makes a load fail on purpose says nothing. */
export const quiet = Logger.layer([]);

/** Lets what is waiting on a promise or a timer run. */
export const settle = (): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, 0));

export const Walls = Schema.Struct({ walls: Schema.Array(Schema.Int) });
export const Wall = Component.define("lv/Wall", { at: Field.i32 });
const Progress = Singleton.define(
  "lv/Progress",
  { level: Field.i32, builds: Field.i32 },
  { level: 1, builds: 0 }
);
const Levels = Assets.family("lv/Level", (level: number) => ({
  layout: Assets.json(`/levels/${level}.json`, Walls),
}));
const level = Effect.map(
  Singleton.Read(Progress),
  (progress) => progress.level
);
const Build = Action.define("lv/Build", {
  payload: Schema.Struct({
    level: Schema.Int,
    walls: Schema.Array(Schema.Int),
  }),
});
// A level replaces the one before: its walls go, and the new ones come.
export const build = Action.handler(Build, function* ({ walls }) {
  const commands = yield* Commands.spawns(Wall);
  (yield* Query.View(Query.all(Wall))).each((_, entity) => {
    commands.despawn(entity);
  });
  for (const at of walls) {
    commands.spawn(Wall.of({ at }));
  }
  (yield* Singleton.Write(Progress)).builds += 1;
});
export const Go = Action.define("lv/Go", {
  payload: Schema.Struct({ level: Schema.Int }),
});
const LevelReady = Assets.onReady(Levels, level, build, ({ layout }, at) => ({
  level: at,
  walls: layout.walls,
}));
export const Rules = Plugin.make("lv/Rules", {
  plugins: [LevelReady],
  handlers: [
    Action.handler(Go, function* ({ level: to }) {
      (yield* Singleton.Write(Progress)).level = to;
    }),
  ],
});
const Shown = Plugin.make("lv/Shown", {
  plugins: [Rules],
  systems: [Assets.during(Levels, level)],
});
export const LevelGame = App.define({ plugins: [Shown] });
export const makeLevels = () =>
  App.make(LevelGame, { hashEvery: 1 }).pipe(Seed.withSeed(0));
export const levelFiles = {
  "/levels/1.json": '{"walls":[]}',
  "/levels/2.json": '{"walls":[4,5]}',
};
/** A frame, what loads meanwhile, the input stage and a tick, as a driver runs them. */
export const play = Effect.fnUntraced(function* (
  app: App.Any<never>,
  turns = 4
) {
  for (let turn = 0; turn < turns; turn++) {
    yield* app.frame();
    yield* Effect.promise(settle);
    yield* app.input();
    yield* app.tick(1);
  }
});
export const handedOver = (log: readonly Action.LogEntry[]) =>
  log.flatMap((entry) =>
    !Action.isHashCheck(entry) &&
    entry.name === "arcadekit/Assets.onReady(lv/Level)"
      ? [entry.payload]
      : []
  );
export const buildsOf = (app: Pick<App.Any, "read">) =>
  Effect.map(app.read(Singleton.Read(Progress)), (progress) => progress.builds);
