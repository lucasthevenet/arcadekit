// TETSU is black raku with red lacquer.
fn tetsuSkin(s: Spot) -> Material {
  var m = Material(mix(vec3f(0.018, 0.016, 0.017), vec3f(0.045, 0.03, 0.028), noise3(s.p * 40.0)), 0.42, 0.0, 0.55, 0.0, vec3f(0.0));
  m.albedo = mix(m.albedo, vec3f(0.42, 0.018, 0.012), s.accent);
  m.coat = mix(m.coat, 1.0, s.accent);
  m.glow = s.glow * vec3f(14.0, 5.0, 1.1);
  return m;
}
