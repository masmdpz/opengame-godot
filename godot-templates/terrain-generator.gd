# TerrainGenerator — OpenGame Batch 6 reusable procedural terrain.
#
# Attach to a MeshInstance3D. On `_ready` it builds a heightmap grid mesh
# from FastNoiseLite (seeded, so the same settings always make the same
# terrain) and assigns it to the node. Use `height_at(x, z)` to place objects,
# NPCs, or the player on the terrain surface. Call `generate()` again after
# changing an exported setting at runtime to rebuild. StaticBody3D collision
# is NOT generated here — for a walkable terrain, add a StaticBody3D with a
# matching heightmap collision shape, or flatten the play area.
#
# Usage: copy this file into the project (for example scripts/terrain_generator.gd),
# then attach it to a MeshInstance3D with the builder's `script` field.
extends MeshInstance3D

@export var terrain_size: Vector2 = Vector2(32, 32)
@export var subdivisions: int = 32
@export var height_scale: float = 4.0
@export var noise_frequency: float = 0.05
@export var noise_seed: int = 0
@export var auto_generate: bool = true

var _noise: FastNoiseLite = null


func _ready() -> void:
	_noise = FastNoiseLite.new()
	_noise.seed = noise_seed
	_noise.frequency = noise_frequency
	if auto_generate:
		generate()


func height_at(world_x: float, world_z: float) -> float:
	if _noise == null:
		return 0.0
	var local_x = world_x - global_position.x
	var local_z = world_z - global_position.z
	return _noise.get_noise_2d(local_x, local_z) * height_scale


func generate() -> void:
	if _noise == null:
		_noise = FastNoiseLite.new()
		_noise.seed = noise_seed
		_noise.frequency = noise_frequency
	var verts_x = subdivisions + 1
	var verts_z = subdivisions + 1
	var vertices = PackedVector3Array()
	var indices = PackedInt32Array()
	vertices.resize(verts_x * verts_z)
	for z in verts_z:
		for x in verts_x:
			var local_x = (float(x) / float(subdivisions) - 0.5) * terrain_size.x
			var local_z = (float(z) / float(subdivisions) - 0.5) * terrain_size.y
			var height = _noise.get_noise_2d(local_x, local_z) * height_scale
			vertices[z * verts_x + x] = Vector3(local_x, height, local_z)
	for z in subdivisions:
		for x in subdivisions:
			var a = z * verts_x + x
			var b = a + 1
			var c = a + verts_x
			var d = c + 1
			indices.append_array([a, c, b, b, c, d])
	var arrays: Array = []
	arrays.resize(Mesh.ARRAY_MAX)
	arrays[Mesh.ARRAY_VERTEX] = vertices
	arrays[Mesh.ARRAY_INDEX] = indices
	var array_mesh = ArrayMesh.new()
	array_mesh.add_surface_from_arrays(Mesh.PRIMITIVE_TRIANGLES, arrays)
	var surface_tool = SurfaceTool.new()
	surface_tool.create_from(array_mesh, 0)
	surface_tool.generate_normals()
	mesh = surface_tool.commit()
