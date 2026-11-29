---
"arcadekit": minor
---

What only a page can use is laid out as Effect 4.1.4 lays out a folder of modules, as `arcadekit/Net` is: `arcadekit/Browser` gives its modules as namespaces, `import { Browser, Audio } from "arcadekit/Browser"`, and each module is an entry of its own at its path, `arcadekit/Browser/Browser` and `arcadekit/Browser/Audio`. What they keep to themselves sits beside them in `src/Browser/`, and is no entry. Part of #265.
