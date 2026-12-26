/** The checkpoint of a session: its clock, its seed, its roster and its tree of nodes. */
export const checkpoint = 6
/** A recording: the start, the roster changes and every member's frames. */
export const replay = 11
/** Frames, roster changes, authority messages and pauses between the peers of a session. */
export const wire = 11
