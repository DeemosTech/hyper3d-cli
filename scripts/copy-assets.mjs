import { copyFile, chmod } from 'node:fs/promises';
await copyFile(
  new URL('../README.md', import.meta.url),
  new URL('../packages/cli/README.md', import.meta.url),
);
for (const schema of ['base_schema.json', 'canary_schema.json']) {
  await copyFile(
    new URL(`../packages/cli/src/${schema}`, import.meta.url),
    new URL(`../packages/cli/dist/${schema}`, import.meta.url),
  );
}
await chmod(new URL('../packages/cli/dist/index.js', import.meta.url), 0o755);
