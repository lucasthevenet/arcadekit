/** The checkpoint of a session: the version of its rules, its clock, its seed, its players and its tree of nodes. */
export const checkpoint = 10
/** A recording: the start, who came and went, every player's frames and what the authority said. */
export const replay = 15
/** Frames, who comes and goes, which seats of a machine play, authority messages, pauses, what a machine that joins lacks, and what a player may know. */
export const wire = 21
/** What a room saves: a checkpoint and whose its players are. */
export const room = 1
