---
"arcadekit": minor
---

The folder entry of what only a page can use is spelled `arcadekit/Browser`, in the case of the package's other modules, and each of its modules is an entry under it. Their reference pages moved with them, to `/reference/arcadekit/Browser/…`, and the old addresses lead nowhere.

**Breaking**

- `arcadekit/browser` is `arcadekit/Browser`: `import { Browser, Audio } from "arcadekit/Browser"`.
- `arcadekit/browser/Browser` and `arcadekit/browser/Audio` are `arcadekit/Browser/Browser` and `arcadekit/Browser/Audio`.
