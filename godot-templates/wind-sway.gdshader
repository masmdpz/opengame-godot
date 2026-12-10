// WindSway — OpenGame Batch 7 reusable wind-sway shader for foliage.
//
// A spatial shader that bends a mesh in the wind: vertices sway sideways
// with a travelling sine wave, stronger near the top so the base stays
// planted (the sway scales with the vertex height). Use it on trees,
// grass, banners, and anything else that should feel alive without an
// animation clip. Tune it from the material:
//
//   wind_strength (0.5) — how far the tips bend, in meters.
//   wind_speed (1.5) — how fast the wave travels, in radians per second.
//   wind_direction (1, 0, 0) — the horizontal direction the wind blows.
//
// The sway is a pure function of TIME and vertex position, so every
// instance of the material sways in sync — give separate materials (or
// separate meshes) different wind_speed values when a whole forest
// swaying in lockstep looks wrong. The shader leaves lighting alone, so
// it composes with the day/night cycle and any StandardMaterial3D look
// the mesh already has; it only moves vertices.
//
// Usage: copy this file into the project (for example
// shaders/wind_sway.gdshader), then give a MeshInstance3D a material
// with `shader: "shaders/wind_sway.gdshader"` and `shaderParams`
// (for example wind_strength 0.8) through the builder's `material`
// field. Set the parameters per material, not per mesh, when one forest
// shares one material.
shader_type spatial;

uniform float wind_strength = 0.5;
uniform float wind_speed = 1.5;
uniform vec3 wind_direction = vec3(1.0, 0.0, 0.0);

void vertex() {
	// Sway grows with height so the base stays planted.
	float height_factor = clamp(VERTEX.y * 0.5 + 0.5, 0.0, 1.0);
	float sway = sin(TIME * wind_speed + VERTEX.x * 0.8 + VERTEX.z * 0.6) * wind_strength * height_factor;
	VERTEX.x += wind_direction.x * sway;
	VERTEX.z += wind_direction.z * sway;
}
