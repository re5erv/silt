# Godot 4.x Project Tools Guide

This skill lets you inspect, edit, validate, and run an existing **Godot 4.x** project selected in **Godot Project Folder** (`res://`).
Use the `godot_*` tools below for all Godot project files instead of `read_file` / `write_file` / `list_files` (which only access SILT's `roof/` workspace).

## Workflow
1. Call `godot_list` and `godot_read` on `project.godot` first to understand the main scene, input actions, autoloads, and folder layout.
2. Always read a file with `godot_read` before modifying it; preserve existing node paths, signals, UIDs, and indentation (tabs).
3. Write changes with `godot_write` (creates an automatic backup in `roof/.backups/` and validates `.tscn` / `.tres` / `.gdextension` / `.gd` syntax before saving).
   - For files longer than ~3000 characters, send chunks: first with `"more": true`, middle with `"append": true, "more": true`, last with `"append": true`.
   - `project.godot` can be edited via `godot_write`, keeping `config_version=5` and existing sections intact.
4. After editing `.gd` scripts, call `godot_check` (pass a `.gd` path, folder, or omit `path` to check the whole project) and fix every reported error.
5. Call `godot_run` only when the user explicitly asks to test/launch the game.
6. Use `godot_restore` (`{"path": "..."}`) to revert the last `godot_write` change on a project file.
7. Never create or edit Godot-generated cache files (`*.import`, `*.uid`, `.godot/`). Remind the user to save open scenes in the Godot editor before editing and click "Reload from disk" if prompted.

## GDScript 2.0 (Godot 4) Rules
- Use `@export`, `@export_range(...)`, `@export_group("...")`, `@onready`, `@tool`, `@rpc` (never Godot 3 `export var`, `onready var`, `puppet/master/remote`, `setget`).
- Use `CharacterBody2D` / `CharacterBody3D` (never `KinematicBody`); set `velocity` and call `move_and_slide()` with **zero arguments**.
- Use `await get_tree().create_timer(1.0).timeout` (never `yield`).
- Call parent overrides via `super._ready()`, `super(delta)`, or `super.method(args)`.
- Signals: declare `signal died(reason: String)`, connect via `button.pressed.connect(_on_pressed)`, emit via `died.emit("fall")`.
- Scenes & utilities: `preload("res://enemy.tscn").instantiate()`, `queue_free()`, `create_tween()`, `is_empty()`, `randf_range()` / `randi_range()`.
- Use strict static typing everywhere (`var speed: float = 200.0`, `func take_damage(amount: int) -> void:`, `Array[Node2D]`, `@onready var sprite: Sprite2D = $Sprite2D`) and tab indentation.

## .tscn Text Scenes (`format=3`)
- Header: `[gd_scene load_steps=N format=3 uid="uid://..."]` where `N = 1 + count([ext_resource]) + count([sub_resource])`. Keep existing `uid="..."` when editing; omit `uid` on brand-new scenes.
- Declare all `[ext_resource ...]` and `[sub_resource ...]` with unique IDs above the first `[node]`.
- Root node has no `parent`; direct children use `parent="."`; deeper nodes use path from root (`parent="Player/Body"`). Signal connections `[connection ...]` go at the bottom after all nodes.

## .tres Resources & .gdextension
- `.tres`: `[gd_resource type="..." load_steps=N format=3]`, unique resource IDs, single `[resource]` section.
- `.gdextension`: preserve all platform keys in `[libraries]` and `[dependencies]` (`windows.debug.x86_64`, `linux.debug.x86_64`, `macos.debug`) — `godot_write` rejects files that drop existing platform entries.
