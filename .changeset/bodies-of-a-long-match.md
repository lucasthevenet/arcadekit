---
"@arcadekit/jolt": patch
---

Physics goes on however many nodes a match has had. The number of a node was also the place of its body in Jolt, and Jolt keeps room for every place up to the last one. So a match took more memory with every node that came and went, and stopped after about a million of them. A body now gets a place of its own.

A save also loads when many of its bodies leave in the very next tick. That failed with "Jolt has no room for a body".
