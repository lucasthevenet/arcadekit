---
"arcadekit": minor
---

`reflect` of `Vec2` and `Vec3` bounces a velocity off the normal of a hit, and `projectOnPlane` slides it along the surface. `project` gives the part along another vector. `angleBetween(normal, up)` is the slope of a surface in radians, from 0 for a floor to π for a ceiling. A normal can have any length, and one of zero leaves the velocity as it is. [Bounce, slide and slopes](https://arcadekit.dev/guides/math/#bounce-slide-and-slopes) shows how.
