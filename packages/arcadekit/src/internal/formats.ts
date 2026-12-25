/** The checkpoint of a session: its clock, its generator, its roster and a flat list of nodes. */
export const checkpoint = 5
/** A recording: the start, the roster changes and every member's frames. */
export const replay = 10
/** Frames, roster changes, authority messages and pauses between the peers of a session. */
export const wire = 10
