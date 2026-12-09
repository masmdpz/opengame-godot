extends CanvasLayer
## Main menu: a centered title screen with Start, Continue, and Quit
## buttons. Attach to a CanvasLayer and it builds its own UI on _ready, so
## no Control children are needed in the scene. Connect start_requested to
## load the first level, continue_requested to load the saved game, and
## quit_requested to quit (the menu never changes scenes or quits itself).
## When save_system_path points at a SaveSystem node, the Continue button
## only shows while a save exists; call refresh() after a save is written
## or deleted. Use show_menu() / hide_menu() to show or hide the screen.

signal start_requested
signal continue_requested
signal quit_requested

@export var game_title: String = "My Game"
@export var save_system_path: NodePath = NodePath("")

var _continue_button: Button
var _menu_visible: bool = true

func _ready() -> void:
	layer = 10
	var center := CenterContainer.new()
	center.set_anchors_preset(Control.PRESET_FULL_RECT)
	add_child(center)
	var box := VBoxContainer.new()
	box.add_theme_constant_override("separation", 12)
	center.add_child(box)
	var title := Label.new()
	title.text = game_title
	title.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	title.add_theme_font_size_override("font_size", 48)
	box.add_child(title)
	var start_button := Button.new()
	start_button.text = "Start"
	start_button.pressed.connect(func() -> void: start_requested.emit())
	box.add_child(start_button)
	_continue_button = Button.new()
	_continue_button.text = "Continue"
	_continue_button.pressed.connect(func() -> void: continue_requested.emit())
	box.add_child(_continue_button)
	var quit_button := Button.new()
	quit_button.text = "Quit"
	quit_button.pressed.connect(func() -> void: quit_requested.emit())
	box.add_child(quit_button)
	refresh()

func refresh() -> void:
	_continue_button.visible = _has_save()

func _has_save() -> bool:
	if save_system_path.is_empty():
		return false
	var save_system = get_node_or_null(save_system_path)
	if save_system == null or not save_system.has_method("has_save"):
		return false
	return bool(save_system.call("has_save"))

func show_menu() -> void:
	_menu_visible = true
	visible = true

func hide_menu() -> void:
	_menu_visible = false
	visible = false

func is_menu_visible() -> bool:
	return _menu_visible
