---
"arcadekit": patch
---

With `authority: "server"`, a view can ask for all nodes of a class before the first one is there. That stopped the page, also when the class hides nothing. The view now gets none. A rule that runs ahead on a page still waits for the room there, because some nodes may be hidden.
