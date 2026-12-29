---
"arcadekit": minor
---

A game can pause itself when the player leaves the page:

```ts
yield* Node.connect(Browser.away, () => phase.go("Pause"))
```

- `Browser.away` is told when the player opens another tab, minimizes the window or goes to another window. A match that is `frozen` by it stands still in the same tick, and so does a match in a room that allows pauses.
- `Browser.visible` and `Browser.focused` say whether the player sees the page and whether it has the focus.
- `story.show("hidden")` puts another tab in front of the page in a test. `"visible"` is another window, and `"focused"` brings the player back.

A page that gets hidden now runs two last ticks before its clock stops, so that its nodes hear of it. Before, it ran none.
