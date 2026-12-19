import { spawnSync } from 'node:child_process';

const API_ROOT = 'https://godotengine.org/asset-library/api';
const POWERSHELL = 'C:/Windows/System32/WindowsPowerShell/v1.0/powershell.exe';

async function fetchJson(url: string, options: { method?: string; body?: string } = {}): Promise<unknown> {
  const method = options.method ?? 'GET';
  const body = options.body ?? '';
  const bodyExpr = body
    ? `[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${Buffer.from(body, 'utf8').toString('base64')}'))`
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

export async function assetStoreSearch(args: AssetSearchArgs = {}) {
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
  const results = Array.isArray(data.result) ? data.result : [];
  return {
    url,
    total_items: data.total_items ?? 0,
    page: data.page ?? 0,
    pages: data.pages ?? 0,
    results: results.map((item) => {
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
      } satisfies AssetSummary;
    }),
  };
}

export async function assetStoreGet(args: AssetIdArgs) {
  if (!args.asset_id) throw new Error('asset_id is required');
  return fetchJson(`${API_ROOT}/asset/${encodeURIComponent(String(args.asset_id))}`);
}

export async function assetStoreDownload(args: AssetIdArgs) {
  if (!args.asset_id) throw new Error('asset_id is required');
  const detail = await assetStoreGet(args) as Record<string, unknown>;
  return {
    asset_id: String(args.asset_id),
    title: str(detail.title),
    download_url: str(detail.download_url),
    browse_url: str(detail.browse_url),
    installer: 'Godot Editor > AssetLib',
    instruction: `Search "${str(detail.title)}" in Godot AssetLib and click Download/Install.`,
  };
}

export async function assetStoreInstall(args: AssetIdArgs) {
  return assetStoreDownload(args);
}
