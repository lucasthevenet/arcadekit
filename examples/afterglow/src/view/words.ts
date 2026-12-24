/** Numbers as a player reads them. */
export function clock(seconds: number | null) {
  if (seconds === null) return "–:––.––"
  const hundredths = Math.round(Math.max(0, seconds) * 100)
  const two = (n: number) => String(n).padStart(2, "0")
  return `${Math.floor(hundredths / 6000)}:${two(Math.floor(hundredths / 100) % 60)}.${two(hundredths % 100)}`
}

const endings: Readonly<Record<string, string>> = { one: "st", two: "nd", few: "rd", other: "th" }
const order = new Intl.PluralRules("en", { type: "ordinal" })
export const ending = (rank: number) => endings[order.select(rank)]!

/** The speed on the dial. It shows 6 km/h for each metre a second instead of 3.6, so the craft feel faster. */
export const dial = (speed: number) => Math.round(speed * 6)

export const colour = (value: number) => `#${value.toString(16).padStart(6, "0")}`
