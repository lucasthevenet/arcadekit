/** A party. Beginning a match emits where it plays. The policy hears that. */
import { Action, App, Event, View } from "arcadekit";
import { Schema } from "effect";

import { BeginMatch } from "./Party.protocol.ts";

export const MatchBegan = Event.define(
  "grimbonk/MatchBegan",
  Schema.Struct({ room: Schema.String })
);

const begin = Action.handler(BeginMatch, function* ({ room }) {
  (yield* Event.Emitter(MatchBegan)).emit({ room });
});

export const PartyWorld = App.define({
  plugins: [View.plugin],
  handlers: [begin],
});
