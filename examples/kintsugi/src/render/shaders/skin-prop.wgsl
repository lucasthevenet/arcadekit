// Rocks, lanterns and whatever else the stage bakes.
fn propSkin(s: Spot) -> Material {
  var m = INERT;
  m.albedo = mix(vec3f(0.05, 0.045, 0.05), vec3f(0.12, 0.10, 0.10), fbm3(s.p * 9.0, 4)); m.rough = 0.7; m.coat = 0.3;
  m.glow = s.glow * vec3f(9.0, 4.0, 1.2);
  return m;
}
