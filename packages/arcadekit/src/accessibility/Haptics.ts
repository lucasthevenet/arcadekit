/** Call from a user gesture. Unsupported or denied feedback resolves to false. */
export async function pulse(options: {
  readonly enabled: boolean
  readonly duration: number
  readonly strength?: number
  readonly gamepad?: Pick<Gamepad, "vibrationActuator">
  readonly vibrate?: (duration: number) => boolean
}) {
  const { enabled, duration, strength = 1 } = options
  if (!enabled) return false
  if (!Number.isFinite(duration) || duration < 0 || !(strength >= 0 && strength <= 1)) throw new RangeError("Invalid feedback")
  if (!strength || !duration) return false
  try {
    const motor = options.gamepad?.vibrationActuator
    if (motor) return await motor.playEffect("dual-rumble", {
      duration, weakMagnitude: strength, strongMagnitude: strength
    }) === "complete"
    if (options.vibrate) return options.vibrate(duration)
    return typeof navigator !== "undefined" && !!navigator.vibrate?.(duration)
  } catch { return false }
}
