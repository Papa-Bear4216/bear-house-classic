/**
 * Anthropic tool definitions → Gemini functionDeclarations.
 *
 * Gemini's generateContent API accepts a subset of OpenAPI schema. Keywords
 * such as maxLength and minimum make the whole tool list 400, which used to
 * disable every Hermes action. Empty object schemas are omitted; genericAction's
 * free-form params object is given an explicit property list Gemini will accept.
 */

import type { ToolDefinition } from './_hermesTools.js';

const DROP_KEYS = new Set([
  'maxLength', 'minLength', 'minimum', 'maximum',
  'exclusiveMinimum', 'exclusiveMaximum', 'additionalProperties',
  '$schema', 'format', 'default', 'examples', 'example',
  'minItems', 'maxItems', 'pattern', 'nullable', '$ref', '$defs',
]);

const GENERIC_PARAM_FIELDS: Array<{ name: string; type: 'string' | 'number' }> = [
  { name: 'name', type: 'string' },
  { name: 'item', type: 'string' },
  { name: 'text', type: 'string' },
  { name: 'title', type: 'string' },
  { name: 'notes', type: 'string' },
  { name: 'note', type: 'string' },
  { name: 'quantity', type: 'string' },
  { name: 'person', type: 'string' },
  { name: 'category', type: 'string' },
  { name: 'priority', type: 'string' },
  { name: 'dueDate', type: 'string' },
  { name: 'date', type: 'string' },
  { name: 'amount', type: 'number' },
];

function toGeminiSchema(schema: unknown): Record<string, unknown> | undefined {
  if (!schema || typeof schema !== 'object' || Array.isArray(schema)) return undefined;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(schema as Record<string, unknown>)) {
    if (DROP_KEYS.has(key)) continue;
    if (key === 'properties' && value && typeof value === 'object' && !Array.isArray(value)) {
      const props: Record<string, unknown> = {};
      for (const [propName, propSchema] of Object.entries(value as Record<string, unknown>)) {
        const child = toGeminiSchema(propSchema);
        if (child) props[propName] = child;
      }
      out.properties = props;
      continue;
    }
    if (key === 'items') {
      const child = toGeminiSchema(value);
      if (child) out.items = child;
      continue;
    }
    if (key === 'required' && Array.isArray(value)) {
      out.required = value.filter((item) => typeof item === 'string');
      continue;
    }
    out[key] = value;
  }
  return out;
}

function schemaForTool(tool: ToolDefinition): ToolDefinition['input_schema'] {
  const schema = JSON.parse(JSON.stringify(tool.input_schema)) as ToolDefinition['input_schema'];
  if (tool.name === 'genericAction') {
    schema.properties.params = {
      type: 'object',
      description: 'Fields to set for this domain. Only include keys that domain accepts, such as name, item, text, notes, quantity, or person.',
      properties: Object.fromEntries(
        GENERIC_PARAM_FIELDS.map((field) => [field.name, { type: field.type, description: field.name }]),
      ),
    };
  }
  return schema;
}

export interface GeminiFunctionDeclaration {
  name: string;
  description: string;
  parameters?: Record<string, unknown>;
}

export function toGeminiFunctionDeclarations(tools: ToolDefinition[]): GeminiFunctionDeclaration[] {
  return tools.map((tool) => {
    const parameters = toGeminiSchema(schemaForTool(tool));
    const props = parameters?.properties;
    const hasProps = !!props && typeof props === 'object' && !Array.isArray(props) && Object.keys(props).length > 0;
    return {
      name: tool.name,
      description: tool.description,
      ...(hasProps ? { parameters } : {}),
    };
  });
}

/** Gemini sometimes returns function-call args as an object, sometimes as a JSON string. */
export function coerceGeminiArgs(raw: unknown): Record<string, unknown> {
  let value = raw;
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value);
    } catch {
      return {};
    }
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const args: Record<string, unknown> = { ...(value as Record<string, unknown>) };
  if (typeof args.params === 'string') {
    try {
      const parsed = JSON.parse(args.params);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) args.params = parsed;
    } catch {
      // Leave the string. Validation will reject the call.
    }
  }
  return args;
}

/** Thinking level for current Gemini 3 models. Omitted for anything older. */
export function geminiThinkingConfig(model: string): { thinkingLevel: 'LOW' | 'MEDIUM' } | undefined {
  if (model.startsWith('gemini-3.8')) return { thinkingLevel: 'MEDIUM' };
  if (model.startsWith('gemini-3.')) return { thinkingLevel: 'LOW' };
  return undefined;
}
