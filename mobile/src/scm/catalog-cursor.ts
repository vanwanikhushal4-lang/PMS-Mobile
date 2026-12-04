export function isCatalogCursor(value: unknown, more: boolean, after?: string): value is string | null | undefined {
  if (value === undefined) return after === undefined;
  if (!more) return value === null;
  return typeof value === 'string' && /^[A-Za-z0-9_-]{12,256}$/.test(value) && value !== after;
}
