#!/usr/bin/env node
import { fileURLToPath } from 'url';
import { loadConfig } from './config.js';
import { GodotBridge } from './godot-bridge.js';
import { buildToolRegistry, getToolGroups, type ToolDefinition } from './tools/index.js';
import { COMMAND_MAP, parseCliFlags } from './tool-cli.js';

type GlobalArgs = {
  projectPath?: string;
  port?: number;
  rest: string[];
};

function parseGlobalArgs(argv: string[]): GlobalArgs {
  const result: GlobalArgs = { rest: [] };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--project' && argv[i + 1]) {
      result.projectPath = argv[++i];
      process.env.GODOT_MCP_PROJECT_PATH = result.projectPath;
      continue;
    }
    if (arg.startsWith('--project=')) {
      result.projectPath = arg.slice('--project='.length);
      process.env.GODOT_MCP_PROJECT_PATH = result.projectPath;
      continue;
    }
    if (arg === '--port' && argv[i + 1]) {
      result.port = Number(argv[++i]);
      continue;
    }
    if (arg.startsWith('--port=')) {
      result.port = Number(arg.slice('--port='.length));
      continue;
    }
    result.rest.push(arg);
  }
  return result;
}

function printJson(value: unknown): void {
  console.log(JSON.stringify(value, null, 2));
}

function disconnectBridges(bridge: GodotBridge): void {
  (bridge as GodotBridge & { __gameBridge?: GodotBridge }).__gameBridge?.disconnect();
  bridge.disconnect();
}

function finish(bridge: GodotBridge): void {
  disconnectBridges(bridge);
}

async function waitForBridge(bridge: GodotBridge, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!bridge.isConnected && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

function printHelp(tools: ToolDefinition[]): void {
  const groups = getToolGroups(tools);
  console.log('godot-cli [--project PATH] [--port PORT] <command> [options]');
  console.log('godot-cli [--project PATH] --tool <toolName> --args <json>');
  console.log('');
  console.log('Built-in commands:');
  console.log('  tools [--json]          List tool definitions');
  console.log('  groups                  List groups and command counts');
  console.log('  help [toolName]         Show tool help');
  console.log('');
  console.log('Groups:');
  for (const group of Object.keys(groups).sort()) {
    console.log(`  ${group} (${groups[group].length} tools)`);
  }
  console.log('');
  console.log('Examples:');
  console.log('  godot-cli project info');
  console.log('  godot-cli asset search --query Kenney --page_length 10');
  console.log('  godot-cli --tool asset_store_get --args "{\\"asset_id\\":1858}"');
}

function printToolHelp(tool: ToolDefinition | undefined): void {
  if (!tool) {
    console.error('Unknown tool');
    process.exitCode = 1;
    return;
  }
  const cliCmd = Object.entries(COMMAND_MAP).find(([, name]) => name === tool.name)?.[0] ?? tool.name;
  console.log(`godot-cli ${cliCmd} [options]`);
  console.log(tool.description);
  console.log('');
  console.log(JSON.stringify(tool.inputSchema, null, 2));
}

async function executeTool(bridge: GodotBridge, tool: ToolDefinition | undefined, params: Record<string, unknown>): Promise<unknown> {
  if (!tool) throw new Error('Unknown tool');
  if (tool.name.startsWith('game_') || tool.group === 'game' || tool.group === 'input') {
    const gameBridge = (bridge as GodotBridge & { __gameBridge?: GodotBridge }).__gameBridge;
    if (gameBridge) await waitForBridge(gameBridge, 5000);
  }
  // Tool handlers log [MCP] lines to stdout; keep stdout pure JSON for CLI consumers.
  const originalLog = console.log;
  console.log = (...args: unknown[]) => {
    const line = args.map((a) => String(a)).join(' ');
    if (line.startsWith('[MCP]')) process.stderr.write(`${line}\n`);
    else originalLog(...args);
  };
  try {
    return await tool.handler(params);
  } finally {
    console.log = originalLog;
  }
}

async function main(): Promise<void> {
  const globalArgs = parseGlobalArgs(process.argv.slice(2));
  const config = loadConfig('./settings.json');
  if (globalArgs.port !== undefined) config.port = globalArgs.port;
  const bridge = new GodotBridge(config.port);
  const connectPromise = bridge.connect().catch(() => undefined);
  const tools = buildToolRegistry(config, bridge);
  const args = globalArgs.rest;

  await Promise.race([connectPromise, new Promise((resolve) => setTimeout(resolve, 5000))]);
  await waitForBridge(bridge, 5000);

  if (args.length === 0 || args[0] === '--help' || args[0] === '-h') {
    printHelp(tools);
    finish(bridge);
    return;
  }

  const first = args[0];

  if (first === 'tools') {
    const json = args.includes('--json');
    const list = tools.map((tool) => ({
      name: tool.name,
      group: tool.group,
      description: tool.description,
      inputSchema: tool.inputSchema,
    }));
    if (json) printJson(list);
    else list.forEach((t) => console.log(`${t.group.padEnd(10)} ${t.name.padEnd(28)} ${t.description}`));
    finish(bridge);
    return;
  }

  if (first === 'groups') {
    printJson(getToolGroups(tools));
    finish(bridge);
    return;
  }

  if (first === 'help') {
    printToolHelp(tools.find((t) => t.name === args[1]));
    finish(bridge);
    return;
  }

  if (first === '--tool') {
    const toolName = args[1];
    const idx = args.indexOf('--args');
    let params: Record<string, unknown> = {};
    if (idx >= 0 && args[idx + 1]) {
      params = JSON.parse(args[idx + 1]) as Record<string, unknown>;
    } else {
      params = parseCliFlags(args.slice(2));
    }
    printJson(await executeTool(bridge, tools.find((t) => t.name === toolName), params));
    finish(bridge);
    return;
  }

  if (args.length === 1) {
    console.error(`Missing command for group: ${first}`);
    console.error('Run: godot-cli help for available commands');
    process.exitCode = 1;
    finish(bridge);
    return;
  }

  const command = args[1];
  const toolName = COMMAND_MAP[`${first} ${command}`];
  const tool = tools.find((t) => t.name === toolName);
  if (!tool) {
    console.error(`Unknown command: ${first} ${command}`);
    process.exitCode = 1;
    finish(bridge);
    return;
  }

  if (args.slice(2).some((a) => a === '--help' || a === '-h')) {
    printToolHelp(tool);
    finish(bridge);
    return;
  }

  printJson(await executeTool(bridge, tool, parseCliFlags(args.slice(2))));
  finish(bridge);
}

if (import.meta.url.startsWith('file:') && process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(JSON.stringify({ error: err instanceof Error ? err.message : String(err) }));
    process.exit(1);
  });
}
