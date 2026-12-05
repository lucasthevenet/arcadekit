/**
 * A game of two players, ada and grace, each with a hero who marches as that
 * player's own control says, which the tests of each player's controls share.
 */
import { Effect } from "effect";

import {
  App,
  Commands,
  Component,
  Field,
  Input,
  Plugin,
  Query,
  System,
} from "../src/index.ts";

export const Walk = Input.axis("pl/Walk", {
  negative: ["KeyA"],
  positive: ["KeyD"],
});
const Hero = Component.define("pl/Hero", {
  player: Field.json<string>(""),
  x: Field.i32,
});
const Heroes = Query.all(Hero).pipe(Query.writes(Hero));
// Each hero walks as its own player's control says.
const March = System.tick("pl/March", function* () {
  const heroes = yield* Query.View(Heroes);
  for (const player of yield* Input.Players) {
    const walk = yield* Input.Read(Walk, player);
    heroes.each((hero) => {
      if (hero.player === player) {
        hero.x += walk;
      }
    });
  }
});
// A hero for ada and one for grace, which march as their players say.
export const Duo = Plugin.make("pl/Duo", {
  plugins: [Input.controls("pl/Controls", [Walk])],
  systems: [March],
  setup: Effect.map(Commands.spawns(Hero), (commands) => {
    commands.spawn(Hero.of({ player: "ada", x: 0 }));
    commands.spawn(Hero.of({ player: "grace", x: 0 }));
  }),
});
export const placesOf = Effect.fnUntraced(function* (
  app: Pick<App.Any, "read">
) {
  const places: Record<string, number> = {};
  (yield* app.read(Query.View(Query.all(Hero)))).each((hero) => {
    places[hero.player] = hero.x;
  });
  return places;
});
