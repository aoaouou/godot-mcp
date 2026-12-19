# dsh-godot-cli

DSH 本地插件：把 Godot CLI 工具直接注册为 DSH 原生工具，不再使用 MCP transport。

- CLI 入口：`@minirui/godot-mcp/dist/godot-cli.js`
- 工具前缀：`godot_`
- 项目路径：通过 `projectPath` 配置传给 `godot-cli --project`
- 每个工具调用都会执行：`godot-cli --tool <toolName> --args <json>`
- 不再依赖 `@deepseek-ai/dsh-mcp-client`

## CLI 用法

```bash
godot-cli --project D:/Games/Godot project info
godot-cli --project D:/Games/Godot asset search --query Kenney
godot-cli --project D:/Games/Godot --tool asset_store_get --args '{"asset_id":1858}'
```
