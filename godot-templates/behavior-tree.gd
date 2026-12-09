extends Node
## Behavior tree: a small data-driven tree for NPC decisions, beyond the
## patrol loop and the enemy-AI state machine. Attach it to an NPC (or as a
## child of one) and declare the tree as nested arrays, with game actions
## and conditions registered as Callables:
##
##   tree.register_action("chase", Callable(npc, "_act_chase"))
##   tree.register_condition("sees_player", Callable(npc, "_cond_sees_player"))
##   tree.set_tree(tree.build(["selector", [
##     ["sequence", [["condition", "sees_player"], ["action", "chase"], ["action", "attack"]]],
##     ["action", "patrol"],
##   ]]))
##
## Statuses: SUCCESS = 0, FAILURE = 1, RUNNING = 2. Sequence runs its
## children in order and remembers a RUNNING child across ticks; Selector
## returns the first SUCCESS; Inverter flips SUCCESS and FAILURE. Actions
## receive (actor, blackboard) and must return a status; conditions receive
## the same and return a bool. The tree ticks every tick_interval seconds
## when auto_tick is true, or call tick_once() from game code. The
## blackboard Dictionary is shared with every action and condition.

const SUCCESS: int = 0
const FAILURE: int = 1
const RUNNING: int = 2

class BTNode:
	func tick(_actor: Node, _blackboard: Dictionary) -> int:
		return 1

class BTSequence extends BTNode:
	var children: Array = []
	var _current: int = 0
	func tick(actor: Node, blackboard: Dictionary) -> int:
		while _current < children.size():
			var status: int = (children[_current] as BTNode).tick(actor, blackboard)
			if status == 2:
				return 2
			if status == 1:
				_current = 0
				return 1
			_current += 1
		_current = 0
		return 0

class BTSelector extends BTNode:
	var children: Array = []
	var _current: int = 0
	func tick(actor: Node, blackboard: Dictionary) -> int:
		while _current < children.size():
			var status: int = (children[_current] as BTNode).tick(actor, blackboard)
			if status == 2:
				return 2
			if status == 0:
				_current = 0
				return 0
			_current += 1
		_current = 0
		return 1

class BTInverter extends BTNode:
	var child: BTNode
	func tick(actor: Node, blackboard: Dictionary) -> int:
		var status: int = child.tick(actor, blackboard)
		if status == 0:
			return 1
		if status == 1:
			return 0
		return 2

class BTAction extends BTNode:
	var callable: Callable
	func tick(actor: Node, blackboard: Dictionary) -> int:
		var result: Variant = callable.call(actor, blackboard)
		if result is int:
			return clampi(result, 0, 2)
		return 1

class BTCondition extends BTNode:
	var callable: Callable
	func tick(actor: Node, blackboard: Dictionary) -> int:
		if bool(callable.call(actor, blackboard)):
			return 0
		return 1

@export var actor_path: NodePath = NodePath("..")
@export var tick_interval: float = 0.1
@export var auto_tick: bool = true

var blackboard: Dictionary = {}
var _root: BTNode
var _actor: Node
var _actions: Dictionary = {}
var _conditions: Dictionary = {}
var _elapsed: float = 0.0
var _last_status: int = 1

func _ready() -> void:
	_actor = get_node_or_null(actor_path)

func register_action(action_name: String, callable: Callable) -> void:
	_actions[action_name] = callable

func register_condition(condition_name: String, callable: Callable) -> void:
	_conditions[condition_name] = callable

func set_tree(root: BTNode) -> void:
	_root = root
	_last_status = 1

func last_status() -> int:
	return _last_status

func status_name(status: int) -> String:
	if status == 0:
		return "SUCCESS"
	if status == 1:
		return "FAILURE"
	return "RUNNING"

func build(spec: Array) -> BTNode:
	if spec.is_empty() or not (spec[0] is String):
		push_error("BehaviorTree: each node spec starts with its type name")
		return null
	var kind: String = spec[0]
	if kind == "sequence":
		var sequence := BTSequence.new()
		for child_spec in spec[1]:
			sequence.children.append(build(child_spec))
		return sequence
	if kind == "selector":
		var selector := BTSelector.new()
		for child_spec in spec[1]:
			selector.children.append(build(child_spec))
		return selector
	if kind == "inverter":
		var inverter := BTInverter.new()
		inverter.child = build(spec[1])
		return inverter
	if kind == "action":
		var action := BTAction.new()
		if not _actions.has(spec[1]):
			push_error("BehaviorTree: unknown action '" + str(spec[1]) + "' — register it first")
			return null
		action.callable = _actions[spec[1]]
		return action
	if kind == "condition":
		var condition := BTCondition.new()
		if not _conditions.has(spec[1]):
			push_error("BehaviorTree: unknown condition '" + str(spec[1]) + "' — register it first")
			return null
		condition.callable = _conditions[spec[1]]
		return condition
	push_error("BehaviorTree: unknown node type '" + kind + "'")
	return null

func tick_once() -> int:
	if _root == null:
		return 1
	if _actor == null:
		_actor = get_node_or_null(actor_path)
	_last_status = _root.tick(_actor, blackboard)
	return _last_status

func _process(delta: float) -> void:
	if not auto_tick or _root == null:
		return
	_elapsed += delta
	if _elapsed >= tick_interval:
		_elapsed = 0.0
		tick_once()
