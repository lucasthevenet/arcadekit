// Old asphalt. The rider crosses a third of a metre while the shutter is open, so everything here is worked out for the
// whole way a point travels under a pixel. Follows the soil, and a line that says where the finish is.

// How much of a slit around x is covered by a stripe.
fn stripe(x: f32, middle: f32, half: f32, slit: f32) -> f32 {
  return clamp((min(x + slit, middle + half) - max(x - slit, middle - half)) / (2. * slit), 0., 1.);
}

fn asphalt(p: vec3f, n: vec3f, road: vec2f, traits: vec4f) -> vec3f {
  let ray = frame.eye - p; let far = length(ray); let eye = ray / far;
  let s = road.x; let u = road.y; let side = abs(u);
  let rx = dpdxCoarse(road); let ry = dpdyCoarse(road); let px = dpdxCoarse(p); let py = dpdyCoarse(p);
  let turn = rx.x * ry.y - rx.y * ry.x; let flip = select(-1., 1., turn > 0.);
  let ahead = normalize((px * ry.y - py * rx.y) * flip + vec3f(0., 1e-9, 0.));
  let right = normalize((py * rx.x - px * ry.x) * flip + vec3f(0., 1e-9, 0.));

  // The way the ground moved under this pixel while the shutter was open, along the road and across it.
  let then = frame.was * vec4f(p, 1.);
  let hop = (at_pixel / view.size - view.shift - (then.xy / then.w * vec2f(.5, -.5) + .5)) * view.size;
  let open = frame.open * mix(.6, 1., ramp(1., 6., distance(p, frame.player.xyz)));
  let go = clamp((rx * hop.x + ry * hop.y) * open, vec2f(-3.), vec2f(3.));
  let slit = .5 * (abs(rx) + abs(ry) + abs(go)) + .0008;
  let fast = ramp(.02, .11, abs(go.x));
  // Every pixel sees another point of that way in each picture, and the blend over time makes one streak of them.
  let hurry = go.yx * (blue(floor(at_pixel * .5), vec2f(19., 51.)) - .5);
  let at = road.yx + hurry; let dx = rx.yx; let dy = ry.yx;

  // ---- the stone: sharp while it stands still, drawn out to streaks at speed
  let drawn = vec2f(2., 32.); var tar = Look(vec4f(0.), vec4f(.5, .5, .7, 1.)); var line = tar;
  if (fast < 1.) { tar = look(ASPHALT, road.yx / 2., rx.yx / 2., ry.yx / 2.); }
  if (fast > 0.) { line = look(STREAKS, road.yx / drawn, rx.yx / drawn, ry.yx / drawn); }
  var albedo = mix(tar.color.rgb, line.color.rgb, fast); let grit = mix(tar.color.a, .35 + .3 * line.color.a, fast);
  let slope = mix(tar.relief.rg * 2. - 1., vec2f(line.relief.r * 2. - 1., 0.) * .28, fast) * (1. - ramp(6., 40., far));
  var rough = .7 - .06 * grit;

  // ---- what years of wheels, sun and road crews left
  let clouds = marks(at / vec2f(11., 73.), dx / vec2f(11., 73.), dy / vec2f(11., 73.));
  let spots = marks(at / vec2f(3.7, 19.), dx / vec2f(3.7, 19.), dy / vec2f(3.7, 19.));
  let lane = u - sign(u) * 1.88; let stretch = 57.; let shift = select(0., 23., u > 0.);
  let piece = floor((s + shift) / stretch); let age = hash21(vec2f(piece, sign(u) + 3.));
  albedo *= (.78 + .44 * age) * (.74 + .5 * clouds.b) * (.8 + .4 * spots.a);
  // No two lengths came out of the same quarry, and the sun bleaches them in clouds.
  let bleached = clamp(.5 + (age - .5) * .8 + (clouds.a - .5) * 1.4 + (spots.g - .5) * .5, 0., 1.);
  albedo *= mix(vec3f(.88, .97, 1.1), vec3f(1.16, 1., .82), bleached);
  let wheel = (abs(lane) - .76) / .31; let track = exp(-wheel * wheel) * (.55 + .7 * spots.b);
  let oil = exp(-lane * lane / .07) * (.3 + spots.a);
  albedo *= (1. - .26 * track) * (1. - .16 * oil); rough -= .1 * track + .05 * oil;

  // Patches where somebody dug, each with a sealed rim.
  let block = floor(s / 21.); let luck = hash22(vec2f(block, 11.)); let more = hash22(vec2f(block, 47.));
  let half = vec2f(.5 + 1.5 * more.x, .35 + .75 * more.y);
  let centre = vec2f((block + .25 + .5 * luck.x) * 21., (luck.y - .5) * 4.6);
  let there = step(more.x, .62);
  let inside = stripe(s, centre.x, half.x, slit.x) * stripe(u, centre.y, half.y, slit.y) * there;
  let around = stripe(s, centre.x, half.x + .035, slit.x) * stripe(u, centre.y, half.y + .035, slit.y) * there - inside;
  albedo *= mix(1., mix(.62, 1.18, step(.45, fract(luck.x * 7.))), inside); rough += .06 * inside;

  // Cracks that were sealed with tar wander along the lanes, others run across.
  let waver = sin(s * .19) * .42 + sin(s * .53 + 1.3) * .19 + sin(s * 1.7 + 4.) * .06 + (spots.g - .5) * .22;
  let along = max(stripe(u, 1.02 + waver, .019, slit.y) * ramp(.45, .55, noise2(vec2f(s * .031, 2.))),
    stripe(u, -2.1 + waver * .8 + sin(s * .11) * .5, .022, slit.y) * ramp(.42, .52, noise2(vec2f(s * .027, 31.))));
  let joint = floor(s / 8.7); let throws = hash22(vec2f(joint, 5.));
  let bow = (sin(u * 1.3 + throws.x * 6.) * .17 + sin(u * 4.1 + throws.y * 6.) * .05 + (spots.g - .5) * .2);
  let reach = step(.42, throws.y) * stripe(u, (throws.x - .5) * 4., 1.4 + 3. * throws.y, slit.y + .1);
  let across = stripe(s, (joint + .3 + .4 * throws.x) * 8.7 + bow, .02, slit.x) * reach;
  let sealed = clamp(max(max(along, across), around), 0., 1.);
  albedo = mix(albedo, vec3f(.024, .023, .023), sealed * .94); rough = mix(rough, .85, sealed); var tarred = sealed;

  // Fine cracks where the surface is tired: under the wheels and near the edge.
  let tired = ramp(.56, .8, clouds.a * .6 + spots.b * .25 + .22 * track + .2 * ramp(2.4, 3.6, side));
  if (tired > 0.) { let web = marks(at / 3.3, dx / 3.3, dy / 3.3).r; albedo *= 1. - .62 * tired * (1. - web); }

  // ---- paint, worn off where the stone stands highest
  let yellow = stripe(side, .125, .052, slit.y); let white = stripe(side, 3.4, .054, slit.y);
  let checks = step(.5, fract((floor((s - FINISH) / .46) + floor(u / .46)) * .5)) * stripe(s, FINISH, .92, slit.x)
    * step(side, 3.3);
  if (yellow + white + checks > 0.) {
    let chips = marks(at / vec2f(1.7, 2.6), dx / vec2f(1.7, 2.6), dy / vec2f(1.7, 2.6)).g;
    let kept = (1. - .8 * ramp(.6, .86, chips + (.5 - grit) * .25 * (1. - fast) + .1 * clouds.b)) * (1. - .55 * inside);
    let cover = min((yellow + white + checks) * kept, 1.);
    let pigment = mix(vec3f(.60, .575, .52), vec3f(.60, .335, .045), step(side, 1.) * (1. - step(.01, checks)))
      * (.74 + .4 * spots.b) * (.8 + .4 * grit);
    albedo = mix(albedo, pigment, cover * .94); rough = mix(rough, .56, cover); tarred *= 1. - cover;
  }

  // ---- the edge: dust drifts over it, and it breaks off into gravel
  var brink = 9.;
  if (side > 1.5) {
    let rag = marks(at / 2.3, dx / 2.3, dy / 2.3); brink = 3.7 + (rag.g - .5) * .26 + (spots.b - .5) * .22;
    let drift = ramp(1.25, .0, brink - side + (rag.b - .5) * 1.1) * (.35 + .5 * clouds.a);
    albedo = mix(albedo, DUST * (.7 + .6 * rag.b), drift * .8); rough = mix(rough, .9, drift); tarred *= 1. - drift;
  }
  var made = surface(albedo, normalize(n - (right * slope.x + ahead * slope.y) * .42), rough);
  // Tar has drunk up its shine: against the sun it stays darker than the stone around it.
  made.f0 = mix(.04, .002, ramp(0., .6, tarred));
  made.open = mix(mix(tar.relief.a, 1., fast), 1., ramp(4., 20., far)) * (1. - .3 * sealed);
  let off = ramp(-.035, .035, side - brink - (grit - .5) * .07);
  if (off > 0.) {
    let ground = soil(Spot(p, n, px, py, s, u, traits.y, 0.));
    made.albedo = mix(made.albedo, ground.albedo, off);
    made.normal = normalize(mix(made.normal, stalks(ground.normal, ground.grass), off));
    made.rough = mix(made.rough, ground.rough, off); made.open = mix(made.open, ground.open, off);
    // The slab ends a hand above the gravel and throws a line of shade on it.
    made.open *= 1. - .4 * off * (1. - ramp(0., .09, side - brink));
  }
  made.open *= contact(p, n);

  // Shade of standing things slides past with the ground. A rider's own shade keeps up with him and stays sharp.
  let late = p + ahead * go.x * (blue(at_pixel, vec2f(3., 17.)) - .5);
  let seen = open_sun(late, n, at_pixel) * body_shade(p, n, blue(at_pixel, vec2f(37., 5.)) * 2. * PI);
  return pixel(light(made, seen, eye), p, LAND);
}
