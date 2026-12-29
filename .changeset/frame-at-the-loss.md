---
"@arcadekit/vgpu": patch
---

A page that draws with `Vgpu` no longer ends with `VGPU-DEVICE-LOST` when it draws a frame right as its GPU device is lost. It skips the frame and goes on with a new device.
