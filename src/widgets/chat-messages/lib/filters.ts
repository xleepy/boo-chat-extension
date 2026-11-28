interface FilterRule {
  pattern: string;
  type: 'text' | 'exact' | 'user' | 'badge';
  word?: RegExp;
  channels?: Set<string>;
  color?: string;
}

export interface MessageText {
  text: string;
  user: string;
  badges: string[];
}

export function readRules(input: string): FilterRule[] {
  const rules: FilterRule[] = [];
  for (const line of input.toLowerCase().split('\n')) {
    let text = line.trim();
    const scope = text.match(/^\[([a-z0-9_, ]+)\]\s*/);
    if (scope) text = text.slice(scope[0].length);
    const color = text.match(/^\{(#[0-9a-f]{6})\}\s*/);
    if (color) text = text.slice(color[0].length);
    const kind = text[0];
    const type = kind === '@' ? 'user' : kind === '#' ? 'badge' : kind === '!' ? 'exact' : 'text';
    const pattern = text.replace(/^[@#=!]/, '').trim();
    if (!pattern) continue;
    const escaped = pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

    rules.push({
      type,
      pattern,
      word:
        type === 'text'
          ? new RegExp('(?<![\\p{L}\\p{N}_])' + escaped + '(?![\\p{L}\\p{N}_])', 'u')
          : undefined,
      channels: scope ? new Set(scope[1].split(',').map((name) => name.trim())) : undefined,
      color: color?.[1],
    });
  }
  return rules;
}

export function matchRule(
  rules: FilterRule[],
  message: MessageText,
  login: string | undefined,
): FilterRule | undefined {
  if (!rules.length) return;
  const text = message.text.toLowerCase();
  return rules.find((rule) => {
    if (rule.channels && (!login || !rule.channels.has(login))) return false;
    if (rule.type === 'user') return message.user.toLowerCase() === rule.pattern;
    if (rule.type === 'badge')
      return message.badges.some((badge) => badge.toLowerCase().includes(rule.pattern));
    if (rule.type === 'exact') return text.trim() === rule.pattern;
    return rule.word?.test(text);
  });
}
