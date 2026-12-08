export const OPEN_CALM_REPLY_EVENT = 'familyos:open-calm-reply';

const CALM_REPLY_INTENT_PATTERNS: RegExp[] = [
  /\bhelp\s+me\s+(?:reply|respond|write\s+back)\s+calmly\b/i,
  /\bcalm\s+reply\b/i,
  /\brewrite\s+(?:this|it|my\s+message)\s+calmly\b/i,
  /\bmake\s+(?:this|it)\s+(?:calmer|nicer|more\s+polite)\b/i,
  /\btone\s+check\b/i,
  /\bde-?escalate\s+(?:this|it|my\s+message)\b/i,
  /\brespond\s+calmly\b/i,
];

export function detectCalmReplyIntent(text: string): boolean {
  const clean = (text || '').trim();
  if (!clean) return false;
  return CALM_REPLY_INTENT_PATTERNS.some((re) => re.test(clean));
}

export function extractDraftFromChatPrompt(text: string): string {
  const clean = (text || '').trim();
  if (!clean) return '';

  const colonIdx = clean.indexOf(':');
  if (colonIdx >= 0) {
    const afterColon = clean.slice(colonIdx + 1).trim();
    if (afterColon.length >= 6) return afterColon;
  }

  const newlineIdx = clean.indexOf('\n');
  if (newlineIdx >= 0) {
    const afterNewline = clean.slice(newlineIdx + 1).trim();
    if (afterNewline.length >= 6) return afterNewline;
  }

  const quoted = clean.match(/"([^"]{6,})"/);
  if (quoted?.[1]) return quoted[1].trim();

  return '';
}
