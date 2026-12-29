/** The checkpoint of a session: its clock, its seed, its players and its tree of nodes. */
export const checkpoint = 7
/** A recording: the start, who came and went, every player's frames and what the authority said. */
export const replay = 12
/** Frames, who comes and goes, which seats of a machine play, authority messages and pauses. */
export const wire = 15
/** What a room saves: a checkpoint and whose its players are. */
export const room = 1
