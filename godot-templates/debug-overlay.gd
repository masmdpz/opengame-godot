extends CanvasLayer
## Debug overlay: a small toggleable panel showing FPS, a target node's
## position, and custom watch lines. Attach to a CanvasLayer node; it builds
## its own panel and labels in _ready, so no Control children are needed in
## the scene. Toggle with F3, or call toggle_overlay() from game code.

@export var target_path: NodePath = NodePath("")
@export var update_interval: float = 0.25
@export var show_fps: bool = true
@export var show_position: bool = true

var _panel: PanelContainer
var _fps_label: Label
var _position_label: Label
var _watch_label: Label
var _watch: Dictionary = {}
var _elapsed: float = 0.0
var _overlay_visible: bool = true

func _ready() -> void:
	layer = 10
	_panel = PanelContainer.new()
	_panel.set_anchors_preset(Control.PRESET_TOP_LEFT)
	_panel.position = Vector2(8, 8)
	add_child(_panel)
	var box := VBoxContainer.new()
	_panel.add_child(box)
	_fps_label = Label.new()
	box.add_child(_fps_label)
	_position_label = Label.new()
	box.add_child(_position_label)
	_watch_label = Label.new()
	box.add_child(_watch_label)
	_refresh()

func _unhandled_input(event: InputEvent) -> void:
	if event is InputEventKey and event.pressed and not event.echo and event.keycode == KEY_F3:
		toggle_overlay()

func toggle_overlay() -> void:
	_overlay_visible = not _overlay_visible
	_panel.visible = _overlay_visible

func is_overlay_visible() -> bool:
	return _overlay_visible

func set_watch(key: String, value: Variant) -> void:
	_watch[key] = str(value)
	_refresh_watch()

func clear_watch(key: String) -> void:
	_watch.erase(key)
	_refresh_watch()

func _process(delta: float) -> void:
	_elapsed += delta
	if _elapsed >= update_interval:
		_elapsed = 0.0
		_refresh()

func _refresh() -> void:
	if show_fps:
		_fps_label.text = "FPS: %d" % Engine.get_frames_per_second()
	else:
		_fps_label.text = ""
	if show_position:
		var target := get_node_or_null(target_path)
		if target != null and target is Node3D:
			var p: Vector3 = (target as Node3D).global_position
			_position_label.text = "Pos: (%.1f, %.1f, %.1f)" % [p.x, p.y, p.z]
		else:
			_position_label.text = "Pos: -"
	else:
		_position_label.text = ""
	_refresh_watch()

func _refresh_watch() -> void:
	var lines: Array[String] = []
	for key in _watch.keys():
		lines.append("%s: %s" % [str(key), str(_watch[key])])
	_watch_label.text = "\n".join(lines)
