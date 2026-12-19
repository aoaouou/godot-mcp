import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { GodotBridge } from '../godot-bridge.js';

const API_ROOT = 'https://godotengine.org/asset-library/api';
const POWERSHELL = 'C:/Windows/System32/WindowsPowerShell/v1.0/powershell.exe';

function psQuoteBase64(value: string): string {
  return Buffer.from(value, 'utf8').toString('base64');
}

async function fetchJson(url: string, options: { method?: string; body?: string } = {}): Promise<unknown> {
  const method = options.method ?? 'GET';
  const body = options.body ?? '';
  const bodyExpr = body
    ? `[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${psQuoteBase64(body)}'))`
    : '$null';
  const script = [
    "$ErrorActionPreference='Stop'",
    `if ('${method}' -eq 'GET') {`,
    `  $r = Invoke-RestMethod -Uri '${url}' -TimeoutSec 30`,
    '} else {',
    "  $headers = @{ 'content-type' = 'application/json' }",
    `  $r = Invoke-RestMethod -Uri '${url}' -Method '${method}' -Body ${bodyExpr} -Headers $headers -TimeoutSec 30`,
    '}',
    '$r | ConvertTo-Json -Depth 20 -Compress',
  ].join('\n');
  const result = spawnSync(POWERSHELL, ['-NoProfile', '-Command', script], {
    windowsHide: true,
    encoding: 'utf8',
  });
  if (result.status !== 0) {
    throw new Error(`request failed: ${result.stderr || result.stdout || result.error}`);
  }
  const text = String(result.stdout ?? '').trim();
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function downloadCandidates(detail: Record<string, unknown>): string[] {
  const candidates: string[] = [];
  const push = (value: string) => {
    if (value && !candidates.includes(value)) candidates.push(value);
  };
  push(str(detail.download_url));
  const browse = str(detail.browse_url).replace(/\/$/, '');
  if (browse.startsWith('https://github.com/')) {
    const repo = browse.slice('https://github.com/'.length);
    push(`https://codeload.github.com/${repo}/zip/refs/heads/main`);
    push(`https://codeload.github.com/${repo}/zip/refs/heads/master`);
    push(`https://github.com/${repo}/archive/refs/heads/main.zip`);
    push(`https://github.com/${repo}/archive/refs/heads/master.zip`);
  }
  const commit = str(detail.download_commit);
  if (browse.startsWith('https://github.com/') && commit) {
    const repo = browse.slice('https://github.com/'.length);
    push(`https://codeload.github.com/${repo}/zip/${commit}`);
  }
  return candidates;
}

async function downloadFile(urls: string[], targetPath: string): Promise<string> {
  mkdirSync(path.dirname(targetPath), { recursive: true });
  const errors: string[] = [];
  for (const url of urls) {
    const script = [
      "$ErrorActionPreference='Stop'",
      `$uri=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${psQuoteBase64(url)}'))`,
      `$out=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${psQuoteBase64(targetPath)}'))`,
      'Invoke-WebRequest -Uri $uri -OutFile $out -UseBasicParsing -TimeoutSec 90',
    ].join('\n');
    const result = spawnSync(POWERSHELL, ['-NoProfile', '-Command', script], {
      windowsHide: true,
      encoding: 'utf8',
    });
    if (result.status === 0) return url;
    errors.push(`${url}: ${String(result.stderr || result.stdout || result.error).split('\n')[0]}`);
  }
  throw new Error(`download failed: ${errors.join(' | ')}`);
}

type AssetSummary = {
  asset_id: string;
  title: string;
  author: string;
  category: string;
  godot_version: string;
  cost: string;
  version_string: string;
  modify_date: string;
  icon_url: string;
};

type AssetSearchArgs = Record<string, unknown> & {
  query?: string;
  type?: string;
  category?: string | number;
  page?: number;
  page_length?: number;
};

type AssetIdArgs = Record<string, unknown> & { asset_id: string | number };

function str(value: unknown): string {
  return String(value ?? '');
}

function summarizeAsset(item: unknown): AssetSummary {
  const a = item as Record<string, unknown>;
  return {
    asset_id: str(a.asset_id),
    title: str(a.title),
    author: str(a.author),
    category: str(a.category),
    godot_version: str(a.godot_version),
    cost: str(a.cost),
    version_string: str(a.version_string),
    modify_date: str(a.modify_date),
    icon_url: str(a.icon_url),
  };
}

function matchesQuery(item: unknown, query: string): boolean {
  if (!query) return true;
  const q = query.toLowerCase();
  const a = item as Record<string, unknown>;
  return ['title', 'author', 'description', 'category', 'version_string']
    .some((key) => str(a[key]).toLowerCase().includes(q));
}

async function callGodot<T>(bridge: GodotBridge | undefined, method: string, args: Record<string, unknown>, timeoutMs = 30000): Promise<T | null> {
  if (!bridge?.isConnected) return null;
  try {
    return await bridge.call(method, args, timeoutMs) as T;
  } catch {
    return null;
  }
}

export async function assetStoreSearch(args: AssetSearchArgs = {}, bridge?: GodotBridge) {
  const params = new URLSearchParams();
  if (args.query) params.set('filter', String(args.query));
  if (args.type) params.set('type', String(args.type));
  if (args.category !== undefined && args.category !== null && args.category !== '') {
    params.set('category', String(args.category));
  }
  if (args.page !== undefined) params.set('page', String(args.page));
  if (args.page_length !== undefined) params.set('page_length', String(args.page_length));
  const url = `${API_ROOT}/asset${params.size ? `?${params.toString()}` : ''}`;
  const data = await fetchJson(url) as Record<string, unknown>;
  const rawResults = Array.isArray(data.result) ? data.result : [];
  let results = rawResults.map(summarizeAsset);

  // Godot Asset Library filter is tag-oriented; add a bounded keyword fallback.
  if (args.query && results.length === 0 && (args.page ?? 0) === 0) {
    const first = await fetchJson(`${API_ROOT}/asset?page=0&page_length=200`) as Record<string, unknown>;
    const pages = Math.min(Number(first.pages ?? 1), 10);
    const limit = Number(args.page_length ?? 40);
    for (let p = 0; p < pages; p++) {
      const pageData = p === 0 ? first : await fetchJson(`${API_ROOT}/asset?page=${p}&page_length=200`) as Record<string, unknown>;
      for (const item of Array.isArray(pageData.result) ? pageData.result : []) {
        if (matchesQuery(item, String(args.query))) results.push(summarizeAsset(item));
      }
      if (results.length >= limit) break;
    }
    results = results.slice(0, limit);
  }

  const output = {
    url,
    total_items: data.total_items ?? results.length,
    page: data.page ?? args.page ?? 0,
    pages: data.pages ?? 0,
    results,
  };
  if (results.length > 0) return output;
  const online = await callGodot<Record<string, unknown>>(bridge, 'asset.search', args);
  return online ?? output;
}

export async function assetStoreGet(args: AssetIdArgs, bridge?: GodotBridge) {
  if (!args.asset_id) throw new Error('asset_id is required');
  const online = await callGodot<Record<string, unknown>>(bridge, 'asset.get', args);
  if (online) return online;
  return fetchJson(`${API_ROOT}/asset/${encodeURIComponent(String(args.asset_id))}`);
}

export async function assetStoreDownload(args: AssetIdArgs, bridge?: GodotBridge) {
  if (!args.asset_id) throw new Error('asset_id is required');
  let detail: Record<string, unknown>;
  try {
    detail = await assetStoreGet({ asset_id: args.asset_id }, bridge) as Record<string, unknown>;
  } catch {
    detail = await fetchJson(`${API_ROOT}/asset/${encodeURIComponent(String(args.asset_id))}`) as Record<string, unknown>;
  }
  return {
    asset_id: String(args.asset_id),
    title: str(detail.title),
    download_url: str(detail.download_url),
    browse_url: str(detail.browse_url),
    installer: 'Godot Editor > AssetLib',
    instruction: `Search "${str(detail.title)}" in Godot AssetLib and click Download/Install.`,
  };
}

export async function assetStoreInstall(args: AssetIdArgs, bridge?: GodotBridge) {
  if (!args.asset_id) throw new Error('asset_id is required');
  const online = await callGodot<Record<string, unknown>>(bridge, 'asset.install', args, 180000);
  if (online) return online;

  const detail = await fetchJson(`${API_ROOT}/asset/${encodeURIComponent(String(args.asset_id))}`) as Record<string, unknown>;
  const downloadUrl = str(detail.download_url);
  const entry = await assetStoreDownload(args);
  if (!downloadUrl) {
    return { ...entry, installed: false, error: 'asset has no download_url' };
  }
  if (!bridge?.isConnected) {
    return {
      ...entry,
      installed: false,
      note: 'Godot editor is not connected. Install from Godot AssetLib after opening the editor.',
    };
  }

  const zipPath = path.join(tmpdir(), 'godot-mcp-assetlib', `${args.asset_id}.zip`);
  const usedUrl = await downloadFile(downloadCandidates(detail), zipPath);
  return await bridge.call('asset.install_local', {
    asset_id: String(args.asset_id),
    zip_path: zipPath,
    title: str(detail.title),
    download_url: usedUrl,
  }, 180000) as Record<string, unknown>;
}
