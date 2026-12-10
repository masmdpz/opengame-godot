# PhysicsZone — OpenGame Batch 7 reusable physics zone (wind / lift / drag).
#
# Attach to an Area3D with a CollisionShape3D child. It applies a steady
# acceleration to every RigidBody3D inside the zone — `acceleration` is in
# meters per second squared, so (0, 30, 0) lifts bodies against gravity,
# (5, 0, 0) blows them sideways like wind, and (0, -20, 0) drags them
# down. The force is mass-scaled (force = acceleration * mass), so a
# heavy crate and a light ball accelerate together. `damping` (default 0)
# multiplies the body's linear velocity down each physics frame, so a
# value of 0.5 makes the zone feel like water or thick air. `body_entered`
# / `body_exited` are the Area3D built-ins; `bodies_in_zone()` counts the
# RigidBody3D bodies currently inside and `is_body_in_zone(body)` checks
# one. CharacterBody3D nodes are not pushed — forces only move
# RigidBody3D — so drive characters with the player controller and use
# the zone for props, projectiles, and physics puzzles. A zone with no
# acceleration and a high damping is a perfectly good "sticky tar pit".
#
# Usage: copy this file into the project (for example
# scripts/physics_zone.gd), then attach it to an Area3D with the
# builder's `script` field and give the Area3D a CollisionShape3D child.
# Set `acceleration` in the scene file (after the script line) or from
# code — a wind zone that turns on and off is just a timer away.
extends Area3D

@export var acceleration: Vector3 = Vector3.ZERO
@export var damping: float = 0.0

var _bodies: Array[RigidBody3D] = []


func bodies_in_zone() -> int:
	return _bodies.size()


func is_body_in_zone(body: RigidBody3D) -> bool:
	return _bodies.has(body)


func _ready() -> void:
	body_entered.connect(_on_body_entered)
	body_exited.connect(_on_body_exited)


func _on_body_entered(body: Node3D) -> void:
	var rigid = body as RigidBody3D
	if rigid != null and not _bodies.has(rigid):
		_bodies.append(rigid)


func _on_body_exited(body: Node3D) -> void:
	var rigid = body as RigidBody3D
	if rigid != null:
		_bodies.erase(rigid)


func _physics_process(delta: float) -> void:
	for body in _bodies:
		if not is_instance_valid(body):
			continue
		if acceleration != Vector3.ZERO:
			body.apply_central_force(acceleration * body.mass)
		if damping > 0.0:
			body.linear_velocity *= maxf(0.0, 1.0 - damping * delta)
