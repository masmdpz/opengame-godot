# AudioManager — OpenGame Batch 6 reusable audio manager.
#
# Attach to any Node (for example a Node3D child of the scene root, or an
# autoload). It owns one music player and a small pool of sound-effect
# players, so gameplay code never manages players itself: `play_music(stream)`
# starts a looping music track, `play_sfx(stream)` plays a one-shot effect
# on the first free pool player, and the volume/enabled settings control each
# bus. Music and effects are plain AudioStreamPlayer nodes, so any imported
# WAV/Ogg stream works; set the stream to loop in its import settings when
# the music should repeat.
#
# Usage: copy this file into the project (for example scripts/audio_manager.gd),
# then attach it to a node with the builder's `script` field and call
# `play_music` / `play_sfx` with imported streams.
extends Node

@export var music_volume_db: float = -12.0
@export var sfx_volume_db: float = -6.0
@export var music_enabled: bool = true
@export var sfx_enabled: bool = true
@export var sfx_pool_size: int = 4

var _music_player: AudioStreamPlayer = null
var _sfx_pool: Array[AudioStreamPlayer] = []


func _ready() -> void:
	_music_player = AudioStreamPlayer.new()
	_music_player.name = "MusicPlayer"
	_music_player.volume_db = music_volume_db
	add_child(_music_player)
	for index in sfx_pool_size:
		var player = AudioStreamPlayer.new()
		player.name = "SfxPlayer%d" % index
		player.volume_db = sfx_volume_db
		add_child(player)
		_sfx_pool.append(player)


func is_music_playing() -> bool:
	return _music_player != null and _music_player.playing


func play_music(stream: AudioStream) -> void:
	if _music_player == null or stream == null:
		return
	if not music_enabled:
		return
	_music_player.stream = stream
	_music_player.play()


func stop_music() -> void:
	if _music_player != null:
		_music_player.stop()


func play_sfx(stream: AudioStream) -> bool:
	if stream == null or not sfx_enabled:
		return false
	for player in _sfx_pool:
		if not player.playing:
			player.stream = stream
			player.play()
			return true
	return false


func set_music_volume(volume_db: float) -> void:
	music_volume_db = volume_db
	if _music_player != null:
		_music_player.volume_db = volume_db


func set_sfx_volume(volume_db: float) -> void:
	sfx_volume_db = volume_db
	for player in _sfx_pool:
		player.volume_db = volume_db


func set_music_enabled(enabled: bool) -> void:
	music_enabled = enabled
	if not enabled:
		stop_music()


func set_sfx_enabled(enabled: bool) -> void:
	sfx_enabled = enabled
