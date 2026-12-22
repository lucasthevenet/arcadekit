/** Keep readers, encoders and structural comparisons on the same generation. */
export const gameCheckpoint = 4
export const replay = 8
/** The flat node list of the scene kernel. */
export const sceneCheckpoint = 5
/** Frames, roster changes and props of a kernel session. Phase 6 folds it into `replay`. */
export const sessionReplay = 9
/** Frames, roster changes and authority messages of a kernel session on the wire. Phase 6 folds it into the above. */
export const sessionWire = 8
