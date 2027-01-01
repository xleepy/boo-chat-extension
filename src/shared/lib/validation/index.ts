export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isTwitchChannelId(value: unknown): value is string {
  return typeof value === 'string' && /^\d{1,20}$/.test(value);
}
