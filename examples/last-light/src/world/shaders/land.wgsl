// The land beside the road and as far as one can see. Follows soil.wgsl and the soil of the theme.
fn country(p: vec3f, n: vec3f, road: vec2f, traits: vec4f) -> vec3f {
  let ray = frame.eye - p; let far = length(ray); let eye = ray / far;
  let spot = Spot(p, n, dpdxCoarse(p), dpdyCoarse(p), road.x, road.y, traits.y, traits.z);
  let ground = soil(spot);
  var s = surface(ground.albedo, stalks(ground.normal, ground.grass), ground.rough);
  s.through = ground.albedo * ground.grass * .45; s.open = ground.open * traits.x;
  var seen = traits.w;
  if (seen > 0.) { seen *= sunshine(p, n, at_pixel); }
  distant(spot, eye, far, ground.grass, &s, &seen);
  if (abs(road.y) < 14.) { s.open *= contact(p, n); }
  return pixel(light(s, seen, eye), p, LAND);
}
