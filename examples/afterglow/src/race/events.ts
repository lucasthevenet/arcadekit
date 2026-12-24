/** What a race announces. The sounds, the results and the records follow from these. `craft` is a craft number. */
import { Schema } from "effect"
import { Message } from "arcadekit"

const craft = Schema.Int

/** A light of the starting signal. The race is on at 0. */
export class Counted extends Message.make("Counted", { left: Schema.Int }) {}
/** A pad threw the craft forward. */
export class Kicked extends Message.make("Kicked", { craft }) {}
/** The craft hit a rail, `force` metres a second into it. */
export class Struck extends Message.make("Struck", { craft, force: Schema.Finite }) {}
/** Two craft knocked into each other. Leaning on one another is not announced. */
export class Bumped extends Message.make("Bumped", { craft, other: craft, force: Schema.Finite }) {}
/** The reactor ran dry. */
export class Flamedout extends Message.make("Flamedout", { craft }) {}
/** A lap is done. `best` says whether it is this craft's fastest so far. */
export class Lapped extends Message.make("Lapped", { craft, lap: Schema.Int, time: Schema.Finite, best: Schema.Boolean }) {}
/** The craft took the flag in place `rank`, `time` seconds after the start. */
export class Finished extends Message.make("Finished", { craft, rank: Schema.Int, time: Schema.Finite }) {}
