/** The buttons of a mouse, in the order of the numbers that the browser and a saved binding give them. */
export const pointerButtons = ["Left", "Middle", "Right", "Back", "Forward"] as const
/** A button of a mouse. `Left` is also a finger and the tip of a pen. */
export type PointerButton = typeof pointerButtons[number]
