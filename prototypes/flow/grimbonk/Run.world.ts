/**
 * A run's rules, pure. Inviting a friend emits an event. Joining the room
 * is not this world's job: the co-op scene's Layer does that.
 */
import { Action, App, Event, Field, Singleton, View } from "arcadekit";
import { Schema } from "effect";

import { Hud, Invite } from "./Play.protocol.ts";

export const Invited = Event.define(
  "grimbonk/Invited",
  Schema.Struct({ code: Schema.NullOr(Schema.String) })
);

/** Internal. No protocol lists it, so a client cannot send it. */
export const Cheat = Action.define("grimbonk/Cheat");

const Score = Singleton.define(
  "grimbonk/Score",
  { points: Field.i32 },
  { points: 0 }
);

const invite = Action.handler(Invite, function* ({ code }) {
  (yield* Event.Emitter(Invited)).emit({ code });
});

const cheat = Action.handler(Cheat, function* () {
  (yield* Singleton.Write(Score)).points += 100;
});

const showHud = View.publish(Hud, function* () {
  return { score: (yield* Singleton.Read(Score)).points };
});

export const RunWorld = App.define({
  plugins: [View.plugin],
  handlers: [invite, cheat],
  systems: [showHud],
});
