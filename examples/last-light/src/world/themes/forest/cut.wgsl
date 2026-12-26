// The holes in the boughs of the forest, for their shade.
fn cut_green(kind: u32, uv: vec2f, traits: vec4f, twigs: f32) -> bool { return kind == 4u && plain(SPRAYS, uv).color.a < .3; }
