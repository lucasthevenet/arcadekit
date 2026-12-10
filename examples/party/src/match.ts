/**
 * The match: a race of two teams, one party each, which a referee under
 * Node orders and the players join. Each player has a runner of its
 * party's team, in the color it picked. A runner that is in goes on a step
 * now and then by itself, and Space gives the player's own a step more. The
 * first runner at the goal wins for its team, and the match is over. A race
 * with no runner in it once it has waited for them is over too, won by
 * nobody.
 */
import { Session } from "@arcadekit/net";
import {
  Action,
  App,
  Commands,
  Component,
  Field,
  Input,
  Plugin,
  Query,
  Random,
  Resource,
  Singleton,
  System,
  Time,
} from "arcadekit";
import { Effect, Schema } from "effect";

import { HEIGHT, Screen, WIDTH } from "./screen.ts";

export const Maps = Schema.Literals(["dunes", "isles"]);
export const Colors = Schema.Literals(["red", "green", "blue"]);

/** How far the goal is on each map, in steps. */
const GOAL = { dunes: 8, isles: 12 } as const;
/** How long the race waits for its runners before it starts without them, in ticks. */
const WAIT = 100;

/**
 * What the referee orders the match from: the map, and who runs for which
 * team in which color. The world holds what it says from the first tick, so
 * each player is sent it with the rest of the game as it comes in.
 */
export const Rules = Resource.make("match/Rules", {
  map: "dunes" as typeof Maps.Type,
  runners: [] as readonly {
    readonly who: string;
    readonly team: string;
    readonly color: typeof Colors.Type;
  }[],
});

const Runner = Component.define("match/Runner", {
  who: Field.json<string>(""),
  team: Field.json<string>(""),
  color: Field.json<string>(""),
  at: Field.i32,
  /** Whether its player is in the match: a runner whose player went stands. */
  here: Field.bool,
});
const Runners = Query.all(Runner).pipe(Query.writes(Runner));
const Seen = Query.all(Runner);
/** The course: its map, how far the goal is, and when and by whom it was won: "" for nobody. */
export const Course = Singleton.define(
  "match/Course",
  {
    map: Field.json<string>(""),
    goal: Field.i32,
    over: Field.i32,
    winner: Field.json<string>(""),
  },
  { map: "", goal: 0, over: 0, winner: "" }
);

/** A player gives its own runner a step. */
export const Step = Action.define("match/Step");

const step = Action.handler(Step, function* (_, { from }) {
  if ((yield* Singleton.Read(Course)).over > 0) {
    return;
  }
  (yield* Query.View(Runners)).each((runner) => {
    if (runner.who === from && runner.here) {
      runner.at += 1;
    }
  });
});
// A player that comes in, or comes back, takes its runner; one that goes
// leaves it standing.
const joined = Action.handler(Session.Joined, function* (_, { from }) {
  (yield* Query.View(Runners)).each((runner) => {
    if (runner.who === from) {
      runner.here = true;
    }
  });
});
const left = Action.handler(Session.Left, function* (_, { from }) {
  (yield* Query.View(Runners)).each((runner) => {
    if (runner.who === from) {
      runner.here = false;
    }
  });
});

// The race starts once every runner is in, or after WAIT ticks without
// those that never came. Once none is in, it is over, and nobody won.
const Race = System.tick("match/Race", function* () {
  const course = yield* Singleton.Write(Course);
  if (course.over > 0) {
    return;
  }
  const runners = yield* Query.View(Runners);
  const { tick } = yield* Time;
  let all = true;
  let any = false;
  runners.each((runner) => {
    all &&= runner.here;
    any ||= runner.here;
  });
  if (!all && tick < WAIT) {
    return;
  }
  if (!any) {
    course.over = tick;
    return;
  }
  const random = yield* Random;
  runners.each((runner) => {
    if (runner.here && random.chance(0.25)) {
      runner.at += 1;
    }
    if (runner.at >= course.goal && course.over === 0) {
      course.over = tick;
      course.winner = runner.team;
    }
  });
});

// Space gives the player's runner a step.
const Push = Input.button("match/Push", ["Space"]);
const Controls = Input.controls("match/Controls", [Push]);
const Keys = System.input("match/Keys", function* () {
  if ((yield* Input.Read(Push)).pressed) {
    (yield* Action.Actions).enqueue(Step);
  }
});

const Draw = System.frame("match/Draw", function* () {
  const screen = yield* Screen;
  if (screen === undefined) {
    return;
  }
  const course = yield* Singleton.Read(Course);
  screen.fillStyle = course.map === "dunes" ? "#2b2418" : "#14262b";
  screen.fillRect(0, 0, WIDTH, HEIGHT);
  screen.font = "14px system-ui, sans-serif";
  let row = 0;
  (yield* Query.View(Seen)).each((runner) => {
    const y = 40 + row * 36;
    row += 1;
    screen.fillStyle = runner.color;
    const length =
      ((WIDTH - 120) * Math.min(runner.at, course.goal)) / course.goal;
    screen.fillRect(100, y, Math.max(4, length), 20);
    screen.fillStyle = "#c8d0e0";
    screen.fillText(`${runner.who} (${runner.team})`, 8, y + 15);
  });
  screen.fillText(
    course.over === 0
      ? `A race on the ${course.map}: Space to run`
      : course.winner === ""
        ? `Nobody ran the race on the ${course.map}`
        : `The ${course.winner} team won on the ${course.map}`,
    8,
    HEIGHT - 12
  );
});

/** Each runner's color, by its player's name, as a match's world holds it. */
export const colorsOf = (app: Pick<App.Any, "read">) =>
  Effect.map(app.read(Query.View(Seen)), (runners) => {
    const colors: Record<string, string> = {};
    runners.each(({ who, color }) => {
      colors[who] = color;
    });
    return colors;
  });

export const Match = App.define({
  plugins: [
    Controls,
    Plugin.make("match/Rules", {
      systems: [Race, Keys, Draw],
      handlers: [step, joined, left],
      // On the referee, from what the matchmaker handed it.
      setup: Effect.gen(function* () {
        const rules = yield* Rules;
        const course = yield* Singleton.Write(Course);
        course.map = rules.map;
        course.goal = GOAL[rules.map];
        const spawns = yield* Commands.spawns(Runner);
        for (const { who, team, color } of rules.runners) {
          spawns.spawn(Runner.of({ who, team, color, at: 0, here: false }));
        }
      }),
    }),
  ],
});
