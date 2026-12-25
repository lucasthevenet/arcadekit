---
"arcadekit": patch
---

A scene with `key: Schema.Int` now gets numbers from `$.key`, `$.all`, `$.from` and `h.key`, and `$.get(Mob, 3)` finds the member. Before, they were text, and that read found nothing.
