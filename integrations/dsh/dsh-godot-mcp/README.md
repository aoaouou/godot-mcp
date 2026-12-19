# dsh-godot-mcp

DSH 本地插件：把 Godot MCP 以官方 `@deepseek-ai/dsh-mcp-client` 子插件方式挂进 DSH。

- MCP 工具前缀：`mcp__godot__*`
- 服务端：`@minirui/godot-mcp`（stdio）
- Godot 项目侧 addon：把上游 `addons/godot_mcp/` 放进项目 `addons/`，并在 Godot 项目设置中启用。
- 配置：`projectPath` 用于离线模式指定项目根；也可通过 `env.GODOT_MCP_PROJECT_PATH` 指定。
