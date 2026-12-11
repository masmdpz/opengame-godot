// Allowlisted Godot templates (Batch 6/7) that openmotion_godot_apply_template
// may install into a Godot project.
//
// This catalogue is the single source of truth for the tool: the MCP schema in
// shared/godot-tools.ts exposes the names as an enum, and the dispatcher in
// godot-projects.ts resolves them to files under godot-templates/ at the
// repository root. A name outside this list is rejected with
// GODOT_TEMPLATE_NOT_FOUND, so a caller can never ask the tool to copy an
// arbitrary host file into a project. Keep the list in sync with the files in
// godot-templates/; the apply-template tests assert the count and that every
// listed file exists.
export type GodotTemplateKind = 'script' | 'shader';

export type GodotTemplate = {
  /** Template name without extension, as passed to the tool. */
  name: string;
  /** File under godot-templates/. */
  file: string;
  kind: GodotTemplateKind;
  description: string;
};

export const godotTemplates: GodotTemplate[] = [
  { name: 'adaptive-music', file: 'adaptive-music.gd', kind: 'script', description: 'Crossfades between music tracks on two players so area or combat music changes smoothly.' },
  { name: 'animation-state-sync', file: 'animation-state-sync.gd', kind: 'script', description: 'Plays the matching AnimationPlayer animation for the player controller movement state (idle, walk, run).' },
  { name: 'audio-manager', file: 'audio-manager.gd', kind: 'script', description: 'Owns one looping music player and a small pool of one-shot sound-effect players.' },
  { name: 'behavior-tree', file: 'behavior-tree.gd', kind: 'script', description: 'Small data-driven behavior tree for NPC decisions, with actions and conditions registered as Callables.' },
  { name: 'camera-rig-3d', file: 'camera-rig-3d.gd', kind: 'script', description: 'Follow-camera rig with exponential smoothing, a fixed world offset, look-at, and decaying impact shake.' },
  { name: 'cinematic-sequence', file: 'cinematic-sequence.gd', kind: 'script', description: 'Plays a sequence of camera shots, switching the current Camera3D per shot and emitting shot signals.' },
  { name: 'combat-abilities', file: 'combat-abilities.gd', kind: 'script', description: 'Light and heavy attacks with independent cooldowns and ranges against a damageable target.' },
  { name: 'day-night-cycle', file: 'day-night-cycle.gd', kind: 'script', description: 'Turns a DirectionalLight3D into the sun: a 24-hour clock drives light rotation, energy, and color.' },
  { name: 'debug-overlay', file: 'debug-overlay.gd', kind: 'script', description: 'Toggleable panel showing FPS, a target node position, and custom watch lines; toggled with F3.' },
  { name: 'dialogue-runner', file: 'dialogue-runner.gd', kind: 'script', description: 'Walks through dialogue lines and emits line_changed and dialogue_finished signals for a HUD to listen to.' },
  { name: 'enemy-ai-3d', file: 'enemy-ai-3d.gd', kind: 'script', description: 'Enemy state machine cycling through PATROL waypoints, CHASE within detect range, and ATTACK.' },
  { name: 'equipment', file: 'equipment.gd', kind: 'script', description: 'Named equipment slots (weapon, armor, accessory) holding inventory-shaped items with numeric stat bonuses.' },
  { name: 'event-trigger-3d', file: 'event-trigger-3d.gd', kind: 'script', description: 'Area3D trigger emitting triggered and exited when a physics body enters or leaves the zone.' },
  { name: 'game-state-recorder', file: 'game-state-recorder.gd', kind: 'script', description: 'Records watched properties and callables into timestamped snapshots for automated playtest verification.' },
  { name: 'health-component', file: 'health-component.gd', kind: 'script', description: 'Health and damage tracking with a short invulnerability window, healing, and health/damage/death signals.' },
  { name: 'interaction-3d', file: 'interaction-3d.gd', kind: 'script', description: 'Reports what a child RayCast3D aims at; any node with an interact method and optional prompt is interactable.' },
  { name: 'inventory', file: 'inventory.gd', kind: 'script', description: 'Stacked item inventory with a capacity limit, emitting inventory_changed whenever its contents change.' },
  { name: 'lod-manager', file: 'lod-manager.gd', kind: 'script', description: 'Switches High/Medium/Low child detail groups by camera distance, falling back to the nearest coarser group.' },
  { name: 'main-menu', file: 'main-menu.gd', kind: 'script', description: 'Centered title screen with Start, Continue, and Quit buttons that builds its own UI on _ready.' },
  { name: 'navigator-3d', file: 'navigator-3d.gd', kind: 'script', description: 'Walks a CharacterBody3D along a NavigationAgent3D path to a destination set with set_destination.' },
  { name: 'npc-patrol-3d', file: 'npc-patrol-3d.gd', kind: 'script', description: 'Patrol behaviour walking a CharacterBody3D between Marker3D waypoints in a sibling Waypoints container.' },
  { name: 'pause-menu', file: 'pause-menu.gd', kind: 'script', description: 'Pause menu that hides itself on _ready and keeps receiving input while the tree is paused.' },
  { name: 'performance-profiler', file: 'performance-profiler.gd', kind: 'script', description: 'Records frame times and reports count, average/minimum/maximum, the 95th percentile, and slow frames.' },
  { name: 'physics-zone', file: 'physics-zone.gd', kind: 'script', description: 'Applies a steady wind, lift, or drag acceleration to every RigidBody3D inside an Area3D zone.' },
  { name: 'player-controller-3d', file: 'player-controller-3d.gd', kind: 'script', description: 'Third-person character controller with camera-relative WASD movement, jumping with coyote time and a jump buffer.' },
  { name: 'procedural-animator', file: 'procedural-animator.gd', kind: 'script', description: 'Keyframe-free animation: a gentle vertical bob plus a slow rotation sway for any Node3D.' },
  { name: 'procedural-scatter', file: 'procedural-scatter.gd', kind: 'script', description: 'Fills an area with seeded, randomly rotated box props so the same seed always builds the same field.' },
  { name: 'progression', file: 'progression.gd', kind: 'script', description: 'Experience and level system: add_xp returns levels gained and tracks total XP and XP toward the next level.' },
  { name: 'quest-giver', file: 'quest-giver.gd', kind: 'script', description: 'Composes the DialogueRunner, QuestTracker, and Inventory templates into one NPC quest interaction.' },
  { name: 'quest-tracker', file: 'quest-tracker.gd', kind: 'script', description: 'Tracks quests made of sequential objectives and emits quest_started, quest_progress, and completion signals.' },
  { name: 'resource-preloader', file: 'resource-preloader.gd', kind: 'script', description: 'Loads scenes and resources in the background (threaded) so a large world streams in without freezing the game.' },
  { name: 'save-system', file: 'save-system.gd', kind: 'script', description: 'Persists one JSON-safe game-state dictionary to user://savegame.json and loads it back.' },
  { name: 'terrain-generator', file: 'terrain-generator.gd', kind: 'script', description: 'Builds a seeded FastNoiseLite heightmap grid mesh on a MeshInstance3D, with height_at for object placement.' },
  { name: 'wind-sway', file: 'wind-sway.gdshader', kind: 'shader', description: 'Spatial wind-sway shader that bends foliage vertices sideways with a travelling sine wave, stronger near the top.' },
  { name: 'world-chunk-streamer', file: 'world-chunk-streamer.gd', kind: 'script', description: 'Loads and unloads scene chunks by camera distance so a large world never holds every chunk in memory.' },
];

export const godotTemplateNames: string[] = godotTemplates.map(template => template.name);

/**
 * Resolve a caller-supplied template name to its catalogue entry. Accepts the
 * bare name (player-controller-3d) or the file name (player-controller-3d.gd);
 * anything else — including traversal segments — resolves to null.
 */
export function findGodotTemplate(name: unknown): GodotTemplate | null {
  if (typeof name !== 'string') return null;
  const trimmed = name.trim();
  const bare = trimmed.endsWith('.gdshader') ? trimmed.slice(0, -'.gdshader'.length)
    : trimmed.endsWith('.gd') ? trimmed.slice(0, -'.gd'.length)
    : trimmed;
  if (!bare || bare.includes('/') || bare.includes('\\')) return null;
  return godotTemplates.find(template => template.name === bare) ?? null;
}

/** Default project-relative destination: scripts/ for scripts, shaders/ for shaders. */
export function godotTemplateTargetPath(template: GodotTemplate): string {
  return (template.kind === 'shader' ? 'shaders/' : 'scripts/') + template.file;
}
