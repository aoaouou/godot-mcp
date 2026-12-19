import { createRequire } from "node:module";
import path from "node:path";
import z from "@deepseek-ai/schemastery";
import * as mcpClient from "@deepseek-ai/dsh-mcp-client";

/**
 * dsh-godot-mcp: DSH 插件封装。
 *
 * 加载时挂载官方 @deepseek-ai/dsh-mcp-client，指向 @minirui/godot-mcp 的
 * stdio MCP server。Godot 项目侧 addon 启用后，同一 server 会通过 WebSocket
 * 连接 Godot 编辑器；未启用 addon 时仍可使用离线文件/场景读取工具。
 */

const require = createRequire(import.meta.url);

function resolveServerEntry() {
  const candidates = [
    () => require.resolve("@minirui/godot-mcp/dist/server.js"),
    () => {
      const pkg = require.resolve("@minirui/godot-mcp/package.json");
      return path.join(path.dirname(pkg), "dist", "server.js");
    },
  ];
  for (const resolve of candidates) {
    try {
      return resolve();
    } catch {
      // try next
    }
  }
  throw new Error("cannot resolve @minirui/godot-mcp/dist/server.js");
}

const SERVER_ENTRY = resolveServerEntry();

export const name = "godot-mcp";
export const inject = ["tools"];

export const Config = z.object({
  serverName: z.string().pattern(/^[A-Za-z0-9_-]{1,32}$/).default("godot"),
  nodePath: z.string().min(1).default(process.execPath),
  projectPath: z.string().default(""),
  env: z.dict(String).default({}),
  toolCallTimeoutMs: z.number().min(1).max(2147483647).default(120000),
  reconnect: z
    .object({
      enabled: z.boolean().default(true),
      initialDelayMs: z.number().min(1).max(2147483647).default(1000),
      maxDelayMs: z.number().min(1).max(2147483647).default(30000),
      maxAttempts: z.number().step(1).min(1).max(Number.MAX_SAFE_INTEGER).default(10),
    })
    .default({ enabled: true, initialDelayMs: 1000, maxDelayMs: 30000, maxAttempts: 10 }),
});

export async function apply(ctx, config = {}) {
  const env = { ...(config.env ?? {}) };
  if (process.versions.electron !== undefined) {
    env.ELECTRON_RUN_AS_NODE = "1";
  }
  if (config.projectPath) {
    env.GODOT_MCP_PROJECT_PATH = config.projectPath;
  }

  ctx.plugin(mcpClient, {
    transport: "stdio",
    serverName: config.serverName ?? "godot",
    command: config.nodePath ?? process.execPath,
    args: [SERVER_ENTRY],
    env,
    cwd: "",
    toolCallTimeoutMs: config.toolCallTimeoutMs ?? 120000,
    failOnStartupError: false,
    reconnect: {
      enabled: true,
      initialDelayMs: 1000,
      maxDelayMs: 30000,
      maxAttempts: 10,
      ...(config.reconnect ?? {}),
    },
  });
}
