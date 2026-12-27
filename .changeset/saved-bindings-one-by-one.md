---
"arcadekit": patch
---

One saved binding that cannot be read no longer deletes the others. `Input.layerBindings` now reads each binding by itself. One that no longer decodes, such as one that another release wrote, is left out, and its action goes back to its default keys. Before, the player lost every key they had chosen, for every seat, and the next change saved that loss. The saved form stays the same.
