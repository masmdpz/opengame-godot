extends Node
## Quest giver: composes the DialogueRunner, QuestTracker, and Inventory
## templates into one NPC interaction. Attach to an NPC (or as a child of
## one) and wire the three systems via NodePaths. talk() starts the intro
## dialogue; when it finishes, the quest starts. Gameplay code calls
## advance_objective(amount) as the player makes progress; when the quest
## completes, the reward item lands in the inventory and reward_granted
## fires. Talking again while the quest is active replays a reminder line;
## talking after completion replays a thanks line instead of restarting the
## quest. The giver never shows UI itself — connect its signals and the
## dialogue runner's line_changed to HUD labels.

signal quest_started(id: String)
signal quest_completed(id: String)
signal reward_granted(item_id: String, quantity: int)

@export var dialogue_runner_path: NodePath = NodePath("")
@export var quest_tracker_path: NodePath = NodePath("")
@export var inventory_path: NodePath = NodePath("")
@export var quest_id: String = "herbs"
@export var quest_title: String = "Gather Herbs"
@export var intro_lines: Array = [
	{"speaker": "Elder", "text": "The road is long. Bring me 2 herbs and I will reward you."},
	{"speaker": "Hero", "text": "I will find them."},
]
@export var reminder_lines: Array = [
	{"speaker": "Elder", "text": "Still looking for those herbs?"},
]
@export var thanks_lines: Array = [
	{"speaker": "Elder", "text": "Thank you, hero. The village is safe."},
]
@export var objectives: Array = [
	{"description": "Gather herbs", "required": 2},
]
@export var reward_id: String = "herb"
@export var reward_name: String = "Healing Herb"
@export var reward_quantity: int = 2

var _active_dialogue: String = ""
var _rewarded: bool = false

func _ready() -> void:
	var runner = get_node_or_null(dialogue_runner_path)
	if runner != null and runner.has_signal("dialogue_finished"):
		runner.connect("dialogue_finished", Callable(self, "_on_dialogue_finished"))

func _runner() -> Node:
	return get_node_or_null(dialogue_runner_path)

func _tracker() -> Node:
	return get_node_or_null(quest_tracker_path)

func _inventory() -> Node:
	return get_node_or_null(inventory_path)

func talk() -> void:
	var runner = _runner()
	if runner == null or not runner.has_method("start_dialogue"):
		push_error("QuestGiver: no DialogueRunner at dialogue_runner_path")
		return
	if runner.call("is_active"):
		return
	if is_quest_complete():
		_active_dialogue = "thanks"
		runner.call("start_dialogue", thanks_lines)
		return
	if is_quest_active():
		_active_dialogue = "reminder"
		runner.call("start_dialogue", reminder_lines)
		return
	_active_dialogue = "intro"
	runner.call("start_dialogue", intro_lines)

func _on_dialogue_finished() -> void:
	if _active_dialogue != "intro":
		_active_dialogue = ""
		return
	_active_dialogue = ""
	var tracker = _tracker()
	if tracker == null or not tracker.has_method("start_quest"):
		push_error("QuestGiver: no QuestTracker at quest_tracker_path")
		return
	tracker.call("start_quest", quest_id, quest_title, objectives)
	quest_started.emit(quest_id)

func advance_objective(amount: int = 1) -> void:
	var tracker = _tracker()
	if tracker == null or not tracker.has_method("advance_objective"):
		return
	tracker.call("advance_objective", quest_id, amount)
	if _rewarded or not is_quest_complete():
		return
	_rewarded = true
	var inventory = _inventory()
	if inventory != null and inventory.has_method("add_item"):
		inventory.call("add_item", reward_id, reward_name, reward_quantity)
	quest_completed.emit(quest_id)
	reward_granted.emit(reward_id, reward_quantity)

func is_quest_active() -> bool:
	var tracker = _tracker()
	if tracker == null or not tracker.has_method("is_quest_active"):
		return false
	return bool(tracker.call("is_quest_active", quest_id))

func is_quest_complete() -> bool:
	var tracker = _tracker()
	if tracker == null or not tracker.has_method("is_quest_complete"):
		return false
	return bool(tracker.call("is_quest_complete", quest_id))
