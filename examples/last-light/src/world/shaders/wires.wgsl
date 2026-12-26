// Wires that hang between two hooks.
struct Hung { p: vec3f, along: vec3f, cover: f32 }
fn hung(start: vec3f, end: vec3f, radius: f32, sag: f32, t: f32, edge: f32) -> Hung {
  let span = end - start; let hang = sag * 4. * t * (1. - t);
  // The whole span swings a little, as heavy things do.
  let swing = sin(frame.clock * 1.4 + start.x) * .05 * (.5 + frame.wind.w) * hang;
  let p = start + span * t + vec3f(frame.wind.x * swing, -hang, frame.wind.y * swing);
  let along = normalize(span + vec3f(0., -sag * 4. * (1. - 2. * t), 0.));
  let ray = frame.eye - p; let away = length(ray);
  let side = normalize(cross(along, ray));
  // Never thinner than a pixel and a bit. What is drawn too wide lets more light through.
  let half = max(radius, .7 * dot_wide() * away);
  return Hung(p + side * edge * half, along, radius / half);
}
fn wire(p: vec3f, way: vec3f, across: f32, share: f32) -> vec4f {
  let along = normalize(way); let eye = normalize(frame.eye - p);
  let side = normalize(cross(along, eye));
  let n = normalize(eye * sqrt(max(1. - across * across, .04)) + side * across);
  var s = surface(vec3f(.045), n, .5);
  // A single hair of shade is hard to see at dusk, so it keeps a little more than its share.
  let cover = pow(share, .7) * (1. - ramp(.45, 1., abs(across)) * (1. - share * share));
  return vec4f(haze(light(s, 1., eye).color, p), cover);
}
