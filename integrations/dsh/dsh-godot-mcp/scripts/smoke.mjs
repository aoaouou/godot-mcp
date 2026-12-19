import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";

const require = createRequire(import.meta.url);
const projectPath = process.argv[2] || "D:/Games/Godot";
const serverEntry = require.resolve("@minirui/godot-mcp/dist/server.js");
const { Client } = await import(pathToFileURL(require.resolve("@modelcontextprotocol/sdk/client/index.js")).href);
const { StdioClientTransport } = await import(
  pathToFileURL(require.resolve("@modelcontextprotocol/sdk/client/stdio.js")).href
);

const env = { ...process.env, GODOT_MCP_PROJECT_PATH: projectPath };
const transport = new StdioClientTransport({
  command: process.execPath,
  args: [serverEntry],
  env,
  cwd: projectPath,
});
const client = new Client({ name: "dsh-godot-smoke", version: "1.0.0" });

try {
  await client.connect(transport);
  const tools = await client.listTools();
  const names = tools.tools.map((t) => t.name);
  console.log(JSON.stringify({
    ok: true,
    toolCount: names.length,
    sampleTools: names.slice(0, 12),
    hasGetProjectInfo: names.includes("get_project_info"),
  }, null, 2));
  if (names.includes("get_project_info")) {
    const result = await client.callTool({ name: "get_project_info", arguments: {} });
    console.log(JSON.stringify({ call: "get_project_info", result }, null, 2));
  }
} finally {
  await client.close();
}
