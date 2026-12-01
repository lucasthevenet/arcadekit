---
"arcadekit": minor
---

`Driver.start` hands back the run's bridge as `run.ui`, for a game with `View.plugin`: a UI reads the game's views with `run.ui.changes(Hud)`, hears its events with `run.ui.events(Ended)`, and sends actions with `run.ui.send(Start)`, with no `View.mount`. For a game without `View.plugin`, `ui` is `undefined`, and its type says so. Given a session, `ui` is its app's bridge, or `undefined` when its game lists no `View.plugin`.

`View.BridgeOf<H, P>` is the type of that bridge, which `Test.make` hands out too. It replaces `Test.UiOf`, which is gone: write `View.BridgeOf`.
