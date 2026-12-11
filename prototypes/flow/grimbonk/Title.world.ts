/** The title's rules. They name no scene and no look. */
import { Action, App, Event, View } from "arcadekit";

import { OpenParty, PlaySolo } from "./Title.protocol.ts";

/** The player chose a run of their own. The policy hears it. */
export const ChoseSolo = Event.define("grimbonk/ChoseSolo");
/** The player chose the party. The policy hears it. */
export const ChoseParty = Event.define("grimbonk/ChoseParty");

const playSolo = Action.handler(PlaySolo, function* () {
  (yield* Event.Emitter(ChoseSolo)).emit();
});

const openParty = Action.handler(OpenParty, function* () {
  (yield* Event.Emitter(ChoseParty)).emit();
});

export const TitleWorld = App.define({
  plugins: [View.plugin],
  handlers: [playSolo, openParty],
});
