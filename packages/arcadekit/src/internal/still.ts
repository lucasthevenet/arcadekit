/** Canvases of this package that show what they showed in the last frame, so that no renderer uploads them again. */
export const still = new WeakSet<object>()
