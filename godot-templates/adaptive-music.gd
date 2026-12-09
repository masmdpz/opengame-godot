extends Node
## Adaptive music: crossfades between music tracks on two players, so area
## or combat music changes smoothly instead of cutting. Attach to any Node
## (a level root, or beside the AudioManager, which keeps owning sound
## effects). play_track(stream, fade_seconds) fades the new track in while
## the old one fades out; stop_music(fade_seconds) fades the current track
## out. Starting a new track while a fade is running kills the old fade and
## starts cleanly from the current pair.

@export var music_volume_db: float = -12.0
@export var default_fade_seconds: float = 2.0

var _player_a: AudioStreamPlayer
var _player_b: AudioStreamPlayer
var _active: AudioStreamPlayer
var _fade_tween: Tween

func _ready() -> void:
	_player_a = AudioStreamPlayer.new()
	_player_a.name = "MusicPlayerA"
	add_child(_player_a)
	_player_b = AudioStreamPlayer.new()
	_player_b.name = "MusicPlayerB"
	add_child(_player_b)
	_active = _player_a

func is_playing() -> bool:
	return _active != null and _active.playing

func current_stream() -> AudioStream:
	if _active == null:
		return null
	return _active.stream

func play_track(stream: AudioStream, fade_seconds: float = -1.0) -> void:
	if stream == null:
		return
	if fade_seconds < 0.0:
		fade_seconds = default_fade_seconds
	if _active.playing and _active.stream == stream:
		return
	if _fade_tween != null and _fade_tween.is_valid():
		_fade_tween.kill()
		# A killed fade may leave the other player sounding: stop it so the
		# new fade starts from a clean pair.
		var stale: AudioStreamPlayer = _player_b if _active == _player_a else _player_a
		stale.stop()
	if not _active.playing:
		_active.stream = stream
		_active.volume_db = music_volume_db
		_active.play()
		return
	var incoming: AudioStreamPlayer = _player_b if _active == _player_a else _player_a
	var outgoing: AudioStreamPlayer = _active
	incoming.stream = stream
	incoming.volume_db = -80.0
	incoming.play()
	_fade_tween = create_tween().set_parallel(true)
	_fade_tween.tween_property(incoming, "volume_db", music_volume_db, fade_seconds)
	_fade_tween.tween_property(outgoing, "volume_db", -80.0, fade_seconds)
	_fade_tween.chain().tween_callback(_on_fade_finished.bind(outgoing))
	_active = incoming

func _on_fade_finished(outgoing: AudioStreamPlayer) -> void:
	outgoing.stop()
	outgoing.volume_db = music_volume_db

func stop_music(fade_seconds: float = 1.0) -> void:
	if not is_playing():
		return
	if _fade_tween != null and _fade_tween.is_valid():
		_fade_tween.kill()
		var stale: AudioStreamPlayer = _player_b if _active == _player_a else _player_a
		stale.stop()
	if fade_seconds <= 0.0:
		_active.stop()
		return
	var outgoing: AudioStreamPlayer = _active
	_fade_tween = create_tween()
	_fade_tween.tween_property(outgoing, "volume_db", -80.0, fade_seconds)
	_fade_tween.tween_callback(_on_fade_finished.bind(outgoing))

func set_music_volume_db(db: float) -> void:
	music_volume_db = db
	if _active != null and _active.playing:
		_active.volume_db = db
