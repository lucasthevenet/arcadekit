---
"arcadekit": patch
---

`$.after` refuses a delay that is not a whole number of ticks of one or more. A `NaN` delay used to schedule a timer that never ran and wrote a checkpoint nothing could restore. A scene that declares an engine message, such as `Physics3D.Contact`, without a world that raises it is refused when it is declared.
