---
"arcadekit": minor
---

`Session.NodeFailed` says which functions the node had called. The stack of the error lists each `Effect.fn` with its file and line, so a rule that fails deep in a helper shows what asked for it. It used to show only a line inside Arcadekit. Functions made with `Effect.fnUntraced` leave no trace, as in Effect.
