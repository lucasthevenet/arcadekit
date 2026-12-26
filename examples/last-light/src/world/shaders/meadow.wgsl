// How grass answers light. Follows sun.wgsl.
fn meadow(p: vec3f, facing: vec3f, color: vec3f, share: vec2f) -> vec3f {
  let ray = frame.eye - p; let away = length(ray); let eye = ray / away; let sun = frame.sun;
  var n = normalize(facing);
  // Blades too thin to tell apart face every way at once.
  let blend = ramp(8., 45., away); let nl = dot(n, sun);
  let front = mix(max(nl * .8 + .2, 0.), .36, blend); let back = mix(max(-nl, 0.), .32, blend);
  let toward = max(dot(-eye, sun), 0.);
  let through = color * THROUGH * (back + .5 * pow(toward, 5.));
  let direct = frame.sun_light.rgb / PI * share.x * (color * front + through);
  n = normalize(n + vec3f(0., .8, 0.));
  // Light that has bounced from straw to straw has taken on its colour.
  let soft = color * mix(BOUNCED, vec3f(1.), share.y * .6) * ambient(n) * share.y;
  return pixel(Lit(direct + soft, soft), p, THING);
}
