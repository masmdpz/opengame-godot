# PlayerController3D — OpenGame Batch 6 reusable third-person character controller.
#
# Attach to a CharacterBody3D node that has a CollisionShape3D child, with a
# Node3D "Pivot" child carrying the Camera3D (Pivot -> Camera3D). The
# controller moves with WASD relative to the camera yaw, jumps with coyote
# time and a jump buffer, and exposes its movement state for AnimationTree
# sync (is_moving, is_sprinting, speed_ratio).
#
# Required input actions (define them in project.godot under [input], or at
# runtime with InputMap): move_left, move_right, move_forward, move_back,
# jump, sprint. Mouse look is optional: set capture_mouse to true and the
# controller rotates the Pivot on mouse motion; leave it false for keyboard
# only (for example in headless tests, where Input.action_press drives it).
#
# Usage: copy this file into the project (for example scripts/player_controller_3d.gd),
# then attach it to the CharacterBody3D with the builder's `script` field.
# The scene needs a floor (StaticBody3D with a CollisionShape3D) for the
# controller to stand on; gravity pulls it down until it lands.
extends CharacterBody3D

@export var speed: float = 5.0
@export var sprint_multiplier: float = 1.6
@export var acceleration: float = 20.0
@export var jump_velocity: float = 4.5
@export var gravity: float = 19.6
@export var coyote_time: float = 0.12
@export var jump_buffer_time: float = 0.12
@export var mouse_sensitivity: float = 0.0025
@export var capture_mouse: bool = false
@export var pivot_path: NodePath = NodePath("Pivot")

var is_moving: bool = false
var is_sprinting: bool = false
var speed_ratio: float = 0.0

var _coyote_timer: float = 0.0
var _jump_buffer_timer: float = 0.0
var _pivot: Node3D = null
var _camera: Camera3D = null


func _find_camera() -> Camera3D:
	if _pivot == null:
		return null
	for child in _pivot.get_children():
		var camera = child as Camera3D
		if camera != null:
			return camera
	return null


func _ready() -> void:
	_pivot = get_node_or_null(pivot_path) as Node3D
	_camera = _find_camera()
	if capture_mouse:
		Input.mouse_mode = Input.MOUSE_MODE_CAPTURED


func _unhandled_input(event: InputEvent) -> void:
	if not capture_mouse or _pivot == null:
		return
	var motion = event as InputEventMouseMotion
	if motion == null:
		return
	_pivot.rotate_y(-motion.relative.x * mouse_sensitivity)
	if _camera != null:
		_camera.rotation.x = clampf(_camera.rotation.x - motion.relative.y * mouse_sensitivity, -1.45, 1.45)


func _input_vector() -> Vector2:
	# Missing actions read as zero instead of logging InputMap errors, so the
	# controller boots cleanly in projects that have not defined them yet.
	# Define move_left/move_right/move_forward/move_back for real play.
	if not InputMap.has_action("move_left"):
		return Vector2.ZERO
	return Input.get_vector("move_left", "move_right", "move_forward", "move_back")


func _physics_process(delta: float) -> void:
	if is_on_floor():
		_coyote_timer = coyote_time
	else:
		_coyote_timer = maxf(_coyote_timer - delta, 0.0)
		velocity.y -= gravity * delta

	if InputMap.has_action("jump") and Input.is_action_just_pressed("jump"):
		_jump_buffer_timer = jump_buffer_time
	else:
		_jump_buffer_timer = maxf(_jump_buffer_timer - delta, 0.0)

	if _jump_buffer_timer > 0.0 and _coyote_timer > 0.0:
		velocity.y = jump_velocity
		_coyote_timer = 0.0
		_jump_buffer_timer = 0.0

	var input_dir = _input_vector()
	var yaw_basis = Basis(Vector3.UP, _pivot.rotation.y) if _pivot != null else Basis(Vector3.UP, rotation.y)
	var direction = (yaw_basis * Vector3(input_dir.x, 0.0, input_dir.y)).normalized()
	is_sprinting = InputMap.has_action("sprint") and Input.is_action_pressed("sprint") and input_dir.length() > 0.1
	var target_speed = speed * (sprint_multiplier if is_sprinting else 1.0)
	var target_velocity = direction * target_speed
	velocity.x = move_toward(velocity.x, target_velocity.x, acceleration * delta)
	velocity.z = move_toward(velocity.z, target_velocity.z, acceleration * delta)
	is_moving = direction.length() > 0.1
	speed_ratio = clampf(Vector2(velocity.x, velocity.z).length() / maxf(target_speed, 0.001), 0.0, 1.0)
	move_and_slide()
