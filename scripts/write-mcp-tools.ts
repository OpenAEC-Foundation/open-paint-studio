// Writes src/supercloud/mcp-tools.json from the assistant's tool definitions (src/siteAppTools.ts). The platform build
// puts it next to the bundle, so the SuperCloud can check the tools; tests/siteAppTools.test.ts fails when it is stale.
import { writeFileSync } from 'node:fs';
import { siteAppToolDefinitions } from '../src/siteAppTools';

const path = new URL('../src/supercloud/mcp-tools.json', import.meta.url);
writeFileSync(path, `${JSON.stringify(siteAppToolDefinitions, null, 2)}\n`);
console.log(`${siteAppToolDefinitions.length} tools written to src/supercloud/mcp-tools.json`);
