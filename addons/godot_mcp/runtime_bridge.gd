extends Node

const RuntimeRpcHandlerClass = preload("res://addons/godot_mcp/runtime_rpc_handler.gd")
const WebSocketServerClass = preload("res://addons/godot_mcp/websocket_server.gd")

const PORT := 6506

var _server
var _handler: RuntimeRpcHandlerClass

func _ready() -> void:
	_handler = RuntimeRpcHandlerClass.new()
	_server = WebSocketServerClass.new()
	_server.client_connected.connect(_on_client_connected)
	_server.client_disconnected.connect(_on_client_disconnected)
	_server.message_received.connect(_on_message_received)
	var err = _server.start(PORT)
	if err != OK:
		push_error("Godot MCP runtime bridge failed to listen on port %d: %d" % [PORT, err])
	else:
		print("Godot MCP runtime bridge listening on port %d" % PORT)

func _process(_delta: float) -> void:
	if _server != null:
		_server.poll()

func _exit_tree() -> void:
	if _server != null:
		_server.stop()
		_server = null

func _on_client_connected(_peer_id: int) -> void:
	print("[MCP Runtime] Client connected")

func _on_client_disconnected(_peer_id: int) -> void:
	print("[MCP Runtime] Client disconnected")

func _on_message_received(peer_id: int, message: String) -> void:
	var response = await _handler.handle(message)
	if response != "":
		_server.send_to(peer_id, response)
