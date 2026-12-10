# ProceduralScatter — OpenGame Batch 7 reusable procedural placement.
#
# Attach to any Node3D. It fills an area with props — `count` items
# scattered inside `radius` meters of the node, each a MeshInstance3D
# box of `item_size` with a random Y rotation, placed by a seeded
# RandomNumberGenerator so the same `seed` always builds the same field.
# `regenerate(new_seed)` clears and rebuilds (same seed gives identical
# positions, a new seed gives a new field), `clear()` removes every
# scattered child, and `item_count()` reports how many exist. The
# scatter only places boxes — swap the mesh per child from a level script
# when the field needs trees, rocks, or grass, or feed it a PackedScene
# later; the placement math (seeded ring positions, Y rotation) stays the
# same. Keep `count` modest per node and scatter in chunks: a thousand
# separate MeshInstance3D nodes is a draw-call problem the LOD manager
# and MultiMeshInstance3D exist to solve.
#
# Usage: copy this file into the project (for example
# scripts/procedural_scatter.gd), then attach it to the node with the
# builder's `script` field. The field builds itself on `_ready`; call
# `regenerate(seed)` to rebuild it with a different seed.
extends Node3D

@export var count: int = 20
@export var radius: float = 10.0
@export var seed: int = 0
@export var item_size: Vector3 = Vector3(1, 1, 1)

var _items: Array[MeshInstance3D] = []


func item_count() -> int:
	return _items.size()


func clear() -> void:
	for item in _items:
		if is_instance_valid(item):
			item.queue_free()
	_items.clear()


func regenerate(new_seed: int) -> void:
	seed = new_seed
	clear()
	_build()


func _ready() -> void:
	_build()


func _build() -> void:
	var rng = RandomNumberGenerator.new()
	rng.seed = seed
	var mesh = BoxMesh.new()
	mesh.size = item_size
	for i in range(count):
		var angle = rng.randf_range(0.0, TAU)
		var distance = sqrt(rng.randf()) * radius
		var item = MeshInstance3D.new()
		item.name = "Item%d" % i
		item.mesh = mesh
		item.position = Vector3(cos(angle) * distance, 0.0, sin(angle) * distance)
		item.rotation.y = rng.randf_range(0.0, TAU)
		add_child(item)
		_items.append(item)
