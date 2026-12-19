extends RefCounted

const RuntimeCommandsClass = preload("res://addons/godot_mcp/editors/runtime_commands.gd")
const InputCommandsClass = preload("res://addons/godot_mcp/editors/input_commands.gd")

var runtime_commands: RuntimeCommandsClass
var input_commands: InputCommandsClass

func _init():
	runtime_commands = RuntimeCommandsClass.new()
	input_commands = InputCommandsClass.new()

func handle(message: String) -> String:
	var parsed = JSON.parse_string(message)
	if parsed == null or typeof(parsed) != TYPE_DICTIONARY:
		return _error_response(null, -32700, "Parse error")
	if not parsed.has("jsonrpc") or parsed["jsonrpc"] != "2.0":
		return _error_response(parsed.get("id", null), -32600, "Invalid Request: not JSON-RPC 2.0")

	var id = parsed.get("id", null)
	var method = String(parsed.get("method", ""))
	var params = parsed.get("params", {})
	if method == "":
		return _error_response(id, -32600, "Invalid Request: missing method")

	var result = await _route(method, params)
	if result.has("error"):
		return _error_response(id, int(result["error"].get("code", -32000)), String(result["error"].get("message", "Unknown error")))
	return _success_response(id, result.get("result", {}))

func _route(method: String, params: Dictionary) -> Dictionary:
	match method:
		"handshake":
			return { "result": { "version": "runtime-1.0.0", "godot_version": Engine.get_version_info()["string"] } }
		"log.print":
			print(String(params.get("message", "")))
			return { "result": { "printed": true } }
		"game.get_tree":
			return runtime_commands.get_tree(params)
		"game.get_node_properties":
			return runtime_commands.get_node_properties(params)
		"game.set_node_property":
			return runtime_commands.set_node_property(params)
		"game.execute_script":
			return runtime_commands.execute_script(params)
		"game.find_nodes_by_script":
			return runtime_commands.find_nodes_by_script(params)
		"game.get_autoload":
			return runtime_commands.get_autoload(params)
		"game.batch_get_properties":
			return runtime_commands.batch_get_properties(params)
		"game.find_ui_elements":
			return runtime_commands.find_ui_elements(params)
		"game.click_button_by_text":
			return runtime_commands.click_button_by_text(params)
		"game.wait_for_node":
			return await runtime_commands.wait_for_node(params)
		"game.find_nearby_nodes":
			return runtime_commands.find_nearby_nodes(params)
		"game.navigate_to":
			return runtime_commands.navigate_to(params)
		"game.get_game_node_property":
			return runtime_commands.get_game_node_property(params)
		"game.capture_frames":
			return runtime_commands.capture_frames(params)
		"game.monitor_properties":
			return runtime_commands.monitor_properties(params)
		"game.start_recording":
			return runtime_commands.start_recording(params)
		"game.stop_recording":
			return runtime_commands.stop_recording(params)
		"game.replay_recording":
			return await runtime_commands.replay_recording(params)
		"input.simulate_key":
			return input_commands.simulate_key(params)
		"input.simulate_mouse_click":
			return input_commands.simulate_mouse_click(params)
		"input.simulate_mouse_move":
			return input_commands.simulate_mouse_move(params)
		"input.simulate_action":
			return input_commands.simulate_action(params)
		"input.simulate_sequence":
			return input_commands.simulate_sequence(params)
		"input.get_input_actions":
			return input_commands.get_input_actions(params)
		"input.set_input_action":
			return input_commands.set_input_action(params)
		_:
			return { "error": { "code": -32601, "message": "Method not found: %s" % method } }

func _success_response(id: Variant, result: Dictionary) -> String:
	return JSON.stringify({ "jsonrpc": "2.0", "id": id, "result": result })

func _error_response(id: Variant, code: int, message: String, data: Variant = null) -> String:
	var error_obj = { "code": code, "message": message }
	if data != null:
		error_obj["data"] = data
	return JSON.stringify({ "jsonrpc": "2.0", "id": id, "error": error_obj })
