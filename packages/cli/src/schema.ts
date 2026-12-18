import { readFile } from 'node:fs/promises';

import { Ajv } from 'ajv';
import { Ajv2020 } from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';

import type { Payload } from './types.js';
import type { Tool } from '@modelcontextprotocol/sdk/types.js';

export const baseSchema: { tools: Tool[] } = JSON.parse(
  await readFile(new URL('./base_schema.json', import.meta.url), 'utf8'),
);

export const canarySchema: { tools: Tool[] } = JSON.parse(
  await readFile(new URL('./canary_schema.json', import.meta.url), 'utf8'),
);

let selectedSchema = baseSchema;

export function useCanarySchema(enabled: boolean) {
  selectedSchema = enabled ? canarySchema : baseSchema;
}

export function requireCanarySchema(feature: string) {
  if (selectedSchema !== canarySchema)
    throw new Error(`${feature} requires --canary-schema`);
}

export function validateInput(schema: Payload, value: unknown) {
  const Constructor = schema.$schema?.includes('2020-12') ? Ajv2020 : Ajv;
  const ajv = new Constructor({
    strict: false,
    strictNumbers: true,
    allErrors: true,
    validateFormats: true,
  });
  (addFormats as unknown as (instance: Ajv) => void)(ajv);
  const validate = ajv.compile(schema);
  if (!validate(value))
    throw new Error(`Invalid tool input: ${ajv.errorsText(validate.errors)}`);
}

export function prepareCall(
  name: string,
  input: Payload,
  remote: Tool | undefined,
  warn: (message: string) => void = (message) =>
    process.stderr.write(`warning: ${message}\n`),
) {
  const tool = selectedSchema.tools.find((tool) => tool.name === name);
  if (!tool) throw new Error(`Unsupported tool: ${name}`);
  if (!remote) throw new Error(`Tool unavailable: ${name}`);
  if (
    input.operation === 'retarget' &&
    !remote.inputSchema.properties?.operation
  )
    throw new Error(`Retarget lookup unavailable: ${name}`);
  if (
    selectedSchema === canarySchema &&
    (name === 'rodin_generate_edit' || name === 'rodin_generate_bang')
  ) {
    // Older servers can silently strip unknown options from a paid request.
    for (const key of Object.keys(input)) {
      if (!Object.hasOwn(remote.inputSchema.properties ?? {}, key))
        throw new Error(`Server does not support ${name} input: ${key}`);
    }
  }
  validateInput(remote.inputSchema, input);
  try {
    validateInput(tool.inputSchema, input);
  } catch {
    warn(
      `${name}: input differs from bundled schema but is accepted by the server`,
    );
  }
  return { name, arguments: input };
}
