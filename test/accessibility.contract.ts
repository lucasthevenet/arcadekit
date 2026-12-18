import { words } from "../examples/accessibility/accessibility.ts"
import { Focus } from "arcadekit/accessibility"
const en = words("en")
en.text("caption", { note: "first" })
// @ts-expect-error unknown text id
en.text("lost")
// @ts-expect-error missing variable
en.text("caption")
// @ts-expect-error unknown placeholder
en.text("score", { score: 1 })
// @ts-expect-error missing plural fallback
en.plural(3, { one: "thing" })
// @ts-expect-error focus needs a DOM root
Focus.group({})
