const prefixes = { text: '=', exact: '!', user: '@', badge: '#' } as const;
type FilterType = keyof typeof prefixes;
const filterTypes = Object.keys(prefixes) as FilterType[];

export interface FilterRule {
  type: FilterType;
  pattern: string;
  channels?: readonly string[];
  color?: string;
}

// Imported text gets an explicit "=" so a literal leading prefix stays part of the text.
export function formatFilterRule({ type, pattern, channels, color }: FilterRule): string {
  const parts: string[] = [];
  if (channels?.length) {
    parts.push('[' + channels.join(', ') + ']');
  }
  if (color) {
    parts.push('{' + color + '}');
  }
  parts.push(prefixes[type] + pattern);
  return parts.join(' ');
}

export function parseFilterRules(input: string): FilterRule[] {
  const rules: FilterRule[] = [];
  for (const line of input.toLowerCase().split('\n')) {
    let text = line.trim();
    const scope = text.match(/^\[([a-z0-9_, ]+)\]\s*/);
    if (scope) {
      text = text.slice(scope[0].length);
    }
    const color = text.match(/^\{(#[0-9a-f]{6})\}\s*/);
    if (color) {
      text = text.slice(color[0].length);
    }
    const type = filterTypes.find((kind) => prefixes[kind] === text[0]);
    if (type) {
      text = text.slice(1).trim();
    }
    if (!text) {
      continue;
    }
    rules.push({
      type: type ?? 'text',
      pattern: text,
      channels: scope?.[1].split(',').map((name) => name.trim()),
      color: color?.[1],
    });
  }
  return rules;
}
