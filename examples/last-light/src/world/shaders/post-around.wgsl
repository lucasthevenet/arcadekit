// The longest streak that may reach a tile from those around it.
const REACH = 6; // tiles
fn around(pixel: vec2f) -> vec4f {
  let at = vec2i(pixel); let size = vec2i(paints.tiles.size); let side = side_of_tile();
  var most = paints.tiles.pixel(vec2u(at)).xy;
  for (var y = -REACH; y <= REACH; y++) { for (var x = -REACH; x <= REACH; x++) {
    let p = at + vec2i(x, y); if (any(p < vec2i(0)) || any(p >= size)) { continue; }
    let v = paints.tiles.pixel(vec2u(p)).xy; let long = length(v);
    if (long <= length(most)) { continue; }
    // Only a streak that points here and is long enough arrives here.
    let away = vec2f(f32(x), f32(y)) * side; let way = v / long;
    let along = abs(dot(away, way)); let across = abs(dot(away, vec2f(-way.y, way.x)));
    if (along < long * .5 + side.y && across < side.y * 1.2) { most = v; }
  } }
  return vec4f(most, 0., 0.);
}
