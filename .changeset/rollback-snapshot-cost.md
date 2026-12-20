---
"arcadekit": patch
---

Reduce the cost of predicting and replaying scenes with many children. In-memory scene snapshots are now frozen class instances with a private ownership marker. Checkpoint and replay formats stay the same.
