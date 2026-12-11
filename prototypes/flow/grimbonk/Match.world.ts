/** A match. It ends itself after a few ticks, which is how it succeeds. */
import { App, Event, System, Time, View } from "arcadekit";
import { Schema } from "effect";

export const MatchEnded = Event.define(
  "grimbonk/MatchEnded",
  Schema.Struct({ score: Schema.Number })
);

const finish = System.tick("grimbonk/Finish", function* () {
  if ((yield* Time).tick === 8) {
    (yield* Event.Emitter(MatchEnded)).emit({ score: 1 });
  }
});

export const MatchWorld = App.define({
  plugins: [View.plugin],
  systems: [finish],
});
