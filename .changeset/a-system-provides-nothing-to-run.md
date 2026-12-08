---
"arcadekit": patch
---

A system, its `System.runIf` condition and its `System.otherwise` no longer copy the services of the fiber each time they run. Each run used to add `Sim` to a copy of about 18 services, though nothing reads `Sim`: it only marks, in a system's requirements, what changes the game. Now it is taken out of the requirements, and nothing is provided. Measured on a 4-core machine, a tick of 10 systems that do no work takes 3.98 µs where it took 5.21 µs (−24%), an input stage with nothing changed 1.70 µs where it took 1.86 µs (−9%), a frame of cues with nothing happened 2.44 µs where it took 2.92 µs (−16%), a frame with a view and no UI there 0.81 µs where it took 0.87 µs (−8%), and a frame of a game at rest 4.33 µs where it took 4.82 µs (−10%). A frame that reads 600 signals takes as long as it did. What a system may do, and where, is checked as it was. Nothing breaks.
