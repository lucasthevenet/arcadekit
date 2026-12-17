import { Native, NativeHost } from "@arcadekit/native"
import { Browser } from "arcadekit/browser"
import { Arena, Boost, Rally } from "../examples/rally.ts"

const mobile = Native.scene(Arena).make({
  view: (h, model) => h.view(
    h.viewport((node, frame) => node.text(frame.props.map)),
    h.view.on("press", new Boost()).children(h.text(String(model.boosts)))
  )
})
const root = Native.scene(Rally).make({
  view: h => {
    // @ts-expect-error HTML tags are unavailable in a native view.
    h.button("Play")
    return h.view(h.children.arena(mobile))
  }
})
NativeHost.register(mobile, { map: "training" })
// @ts-expect-error Matchmaking, party and lobby services must be provided.
NativeHost.register(root, {})
// @ts-expect-error The Arena requires a map.
NativeHost.register(mobile, {})
Browser.scene(Rally).make({
  view: h => {
    // @ts-expect-error A native scene cannot be placed inside HTML.
    return h.main(h.children.arena(mobile))
  }
})
