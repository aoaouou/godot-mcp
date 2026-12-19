import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import path from "node:path";
import z from "@deepseek-ai/schemastery";
import { defineTool } from "@deepseek-ai/dsh-tools";

/**
 * dsh-godot-cli: DSH plugin that exposes Godot CLI capabilities directly.
 * No MCP transport is used. Each registered tool invokes godot-cli.
 */

const require = createRequire(import.meta.url);

function resolveCliEntry() {
  const candidates = [
    () => require.resolve("@minirui/godot-mcp/dist/godot-cli.js"),
    () => {
      const pkg = require.resolve("@minirui/godot-mcp/package.json");
      return path.join(path.dirname(pkg), "dist", "godot-cli.js");
    },
  ];
  for (const resolve of candidates) {
    try {
      return resolve();
    } catch {
      // try next
    }
  }
  throw new Error("cannot resolve @minirui/godot-mcp/dist/godot-cli.js");
}

const CLI_ENTRY = resolveCliEntry();

export const name = "godot-cli";
export const inject = ["tools"];

export const Config = z.object({
  toolPrefix: z.string().default("godot_"),
  projectPath: z.string().default(""),
  nodePath: z.string().min(1).default(process.execPath),
  toolCallTimeoutMs: z.number().min(1).max(2147483647).default(120000),
});

function runCli(args, timeoutMs) {
  const result = spawnSync(process.execPath, [CLI_ENTRY, ...args], {
    encoding: "utf8",
    windowsHide: true,
    timeout: timeoutMs,
    maxBuffer: 64 * 1024 * 1024,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(String(result.stderr || result.stdout || `godot-cli exited with ${result.status}`).trim());
  }
  const stdout = String(result.stdout ?? "").trim();
  if (!stdout) return null;
  try {
    return JSON.parse(stdout);
  } catch {
    return stdout;
  }
}

function scalarSchema(node) {
  const out = {};
  if (node.description) out.description = String(node.description);
  if (node.title) out.title = String(node.title);
  return out;
}

function convertSchemaNode(node) {
  if (!node || typeof node !== "object") return { type: "json" };
  const meta = scalarSchema(node);

  if (Array.isArray(node.oneOf) && node.oneOf.length > 0) {
    const branches = node.oneOf.filter(Boolean).map(convertSchemaNode);
    if (branches.length === 1) return { ...branches[0], ...meta };
    return { oneOf: branches, ...meta };
  }

  const types = Array.isArray(node.type) ? node.type : node.type ? [node.type] : [];
  if (types.length > 1) {
    const branches = types.map((type) => convertSchemaNode({ ...node, type }));
    return { oneOf: branches, ...meta };
  }

  const type = types[0];
  if (type === "object" || node.properties) {
    return {
      type: "object",
      additionalProperties: node.additionalProperties !== false,
      properties: convertParameters(node.properties || {}),
      ...meta,
    };
  }
  if (type === "array") {
    return {
      type: "array",
      ...(node.items ? { items: convertSchemaNode(node.items) } : {}),
      ...meta,
    };
  }
  if (["string", "number", "integer", "boolean", "null"].includes(type)) {
    return {
      type,
      ...(Array.isArray(node.enum) ? { enum: node.enum } : {}),
      ...(node.const !== undefined ? { const: node.const } : {}),
      ...meta,
    };
  }
  return { type: "json", ...meta };
}

function convertParameters(schema) {
  const properties = schema && typeof schema === "object" && schema.properties ? schema.properties : {};
  const required = new Set(Array.isArray(schema?.required) ? schema.required : []);
  const out = {};
  for (const [key, node] of Object.entries(properties)) {
    out[key] = {
      ...convertSchemaNode(node),
      ...(required.has(key) ? { required: true } : {}),
    };
  }
  return out;
}

export async function apply(ctx, config = {}) {
  const projectPath = config.projectPath ?? "";
  const timeoutMs = config.toolCallTimeoutMs ?? 120000;
  const prefix = config.toolPrefix ?? "godot_";
  const baseArgs = projectPath ? ["--project", projectPath] : [];

  const definitions = runCli([...baseArgs, "tools", "--json"], timeoutMs);
  if (!Array.isArray(definitions)) throw new Error("godot-cli tools --json did not return an array");

  for (const tool of definitions) {
    const toolName = `${prefix}${tool.name}`;
    ctx.tools.register(defineTool({
      name: toolName,
      description: String(tool.description || tool.name),
      parameters: convertParameters(tool.inputSchema || {}),
      output: {
        schema: { type: "json" },
        render: (_args, value) => [{ type: "text", text: JSON.stringify(value, null, 2) }],
      },
      timeoutMs,
      async execute(args) {
        return runCli([...baseArgs, "--tool", String(tool.name), "--args", JSON.stringify(args ?? {})], timeoutMs);
      },
    }));
  }
}
