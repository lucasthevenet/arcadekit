---
"arcadekit": patch
---

With `authority: "server"`, a body with a joint now swings on a page as it does in its room. The joint named the other body by the number that its node has in the room. That number means nothing on a page, so the body hung on nothing there while the page ran ahead, and the page learned a number that it should not have.

- What `Body2D.entity` and `Body3D.entity` give is now a reference like a `Node.Ref`, in a joint and also in a state, in props, in a signal and in a message. Each machine has its own number in it.
- A joint to a hidden body says nothing of which one it is. It holds nothing on the page, so what hangs there falls while the page runs ahead, and the room corrects that. Let whoever knows the one body know the other one too.

Pages and rooms need the same version, as before. Saves and recordings stay as they are.
