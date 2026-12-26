// The view of a rider who has fallen.
// How much higher the land is that far from him.
fn climbs(q: vec2f) -> f32 { return dot(frame.down_land, max(vec4f(q.x, -q.x, q.y, -q.y), vec4f(0.))); }
// Whatever grows between the lens and the body must not hide it. `high` is how far up it may reach at a place, as a
// height in the world, `minds` how far that counts there, 0 to 1, and `aside` which way is out of the view.
struct Sight { high: f32, minds: f32, aside: vec2f }
fn sight(at: vec2f) -> Sight {
  if (frame.down.w == 0.) { return Sight(0., 0., vec2f(0.)); }
  let line = frame.eye.xz - frame.down.xz; let long = max(length(line), .5); let way = line / long;
  let q = at - frame.down.xz; let along = dot(q, way) / long; let across = vec2f(-way.y, way.x); let off = dot(q, across);
  // The view narrows from the length of a body to the lens, before which the picture is wide again.
  let wide = mix(1.05, .55, clamp(along, 0., 1.));
  let minds = ramp(wide + .55, wide, abs(off)) * ramp(-1.1 / long, -.5 / long, along) * ramp(1.5, 1.1, along);
  // Up to where his feet may lie it must not hide what is on the land.
  let feet = .8 / long; let low = frame.down.y + climbs(q);
  let high = mix(low, frame.eye.y - .75, clamp((along - feet) / max(1. - feet, .1), 0., 1.));
  return Sight(high, minds * frame.down.w, normalize(way * .8 + across * off / (abs(off) + .4)));
}
// Trees do not give way. Their leaves thin out where they would hang before him. How much of one stays.
fn stays(p: vec3f) -> f32 {
  if (frame.down.w == 0.) { return 1.; }
  let line = frame.down.xyz + vec3f(0., .5, 0.) - frame.eye; let q = p - frame.eye;
  let along = dot(q, line) / dot(line, line); let off = distance(q, line * along) / max(along, .05);
  return 1. - frame.down.w * ramp(1.5, .9, off) * ramp(1., .85, along);
}
