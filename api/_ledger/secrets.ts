const SECRET_PATTERNS: Array<{ reason: string; re: RegExp }> = [
  { reason: 'OpenAI/Anthropic-style key', re: /\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{16,}\b/ },
  { reason: 'Google API key', re: /\bAIza[0-9A-Za-z_-]{20,}\b/ },
  { reason: 'GitHub token', re: /\bgh[pousr]_[A-Za-z0-9]{20,}\b/ },
  { reason: 'Slack token', re: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/ },
  { reason: 'AWS access key', re: /\bAKIA[0-9A-Z]{16}\b/ },
  { reason: 'JWT token', re: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/ },
  { reason: 'Bearer token', re: /\bBearer\s+[A-Za-z0-9._-]{16,}\b/i },
  { reason: 'PEM private key', re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
  { reason: 'SSN pattern', re: /\b\d{3}-\d{2}-\d{4}\b/ },
  { reason: 'Payment card number', re: /\b(?:\d{4}[- ]?){3}\d{4}\b/ },
  { reason: 'Explicit secret assignment', re: /\b(?:password|passwd|secret|api_key|apikey|access_token|refresh_token)\s*[:=]\s*\S{4,}/i },
];

export function containsSecret(text: string): { hasSecret: boolean; reason?: string } {
  if (!text) return { hasSecret: false };
  for (const { reason, re } of SECRET_PATTERNS) {
    if (re.test(text)) return { hasSecret: true, reason };
  }
  return { hasSecret: false };
}
