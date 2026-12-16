export function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

export function str(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value.trim() : typeof value === 'number' && Number.isFinite(value) ? String(value) : fallback;
}

export function firstStr(row: Record<string, unknown>, keys: readonly string[], fallback = ''): string {
  for (const key of keys) {
    const text = str(row[key]);
    if (text) return text;
  }
  return fallback;
}

export function posInt(value: unknown): number | null {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= 2_147_483_647) return value;
  if (typeof value === 'string' && /^[1-9]\d{0,9}$/.test(value.trim())) {
    const parsed = Number(value.trim());
    return Number.isSafeInteger(parsed) && parsed > 0 && parsed <= 2_147_483_647 ? parsed : null;
  }
  return null;
}

export function asList(value: unknown, keys: readonly string[] = ['items', 'data', 'list', 'results', 'rows']): Record<string, unknown>[] {
  if (Array.isArray(value)) return value.map(asRecord).filter((item): item is Record<string, unknown> => item !== null);
  const body = asRecord(value);
  if (!body) return [];
  for (const key of keys) {
    if (Array.isArray(body[key])) {
      return (body[key] as unknown[]).map(asRecord).filter((item): item is Record<string, unknown> => item !== null);
    }
  }
  return [];
}

export function toIsoDay(value: string): string {
  const trimmed = value.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
  const legacy = /^(\d{1,2})([./-])(\d{1,2})\2(\d{4})$/.exec(trimmed);
  if (!legacy) return trimmed;
  return `${legacy[4]}-${legacy[3].padStart(2, '0')}-${legacy[1].padStart(2, '0')}`;
}

export function toLegacyDate(value: string): string {
  const trimmed = value.trim();
  if (/^\d{2}\.\d{2}\.\d{4}$/.test(trimmed)) return trimmed;
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(trimmed);
  if (iso) return `${iso[3]}.${iso[2]}.${iso[1]}`;
  const now = new Date();
  return `${String(now.getDate()).padStart(2, '0')}.${String(now.getMonth() + 1).padStart(2, '0')}.${now.getFullYear()}`;
}

export function todayLegacy(): string {
  const now = new Date();
  return `${String(now.getDate()).padStart(2, '0')}.${String(now.getMonth() + 1).padStart(2, '0')}.${now.getFullYear()}`;
}

export function submissionKey(): string {
  const nonce = () => Math.random().toString(36).slice(2).padEnd(11, '0');
  return [Date.now().toString(36), nonce(), nonce()].join('-');
}

export function isCatalogCursor(value: unknown, more: boolean, after?: string): value is string | null | undefined {
  if (value === undefined) return after === undefined;
  if (!more) return value === null;
  return typeof value === 'string' && value.length >= 12 && value.length <= 256 && value !== after
    && /^(?:[A-Za-z0-9_-]+|v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/.test(value);
}
