import { parseFilterRules } from '@/entities/settings';
import type { FilterRule } from '@/entities/settings';

interface CompiledRule extends Omit<FilterRule, 'channels'> {
  word?: RegExp;
  channels?: ReadonlySet<string>;
}

export interface MessageText {
  text: string;
  user: string;
  badges: string[];
}

export function readRules(input: string): CompiledRule[] {
  return parseFilterRules(input).map(({ channels, ...rule }) => {
    const compiled: CompiledRule = rule;
    if (channels) {
      compiled.channels = new Set(channels);
    }
    if (rule.type === 'text') {
      const escaped = RegExp.escape(rule.pattern);
      compiled.word = new RegExp('(?<![\\p{L}\\p{N}_])' + escaped + '(?![\\p{L}\\p{N}_])', 'u');
    }
    return compiled;
  });
}

export function matchRule(
  rules: CompiledRule[],
  message: MessageText,
  login: string | undefined,
): CompiledRule | undefined {
  if (!rules.length) {
    return;
  }
  const text = message.text.toLowerCase();
  return rules.find((rule) => {
    if (rule.channels && (!login || !rule.channels.has(login))) {
      return false;
    }
    switch (rule.type) {
      case 'user':
        return message.user.toLowerCase() === rule.pattern;
      case 'badge':
        return message.badges.some((badge) => badge.toLowerCase().includes(rule.pattern));
      case 'exact':
        return text.trim() === rule.pattern;
      case 'text':
        return rule.word?.test(text);
    }
  });
}
