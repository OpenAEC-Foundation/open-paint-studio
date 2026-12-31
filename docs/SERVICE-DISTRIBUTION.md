# Paint API service build

This archive contains compiled JavaScript. Requires Node.js 22+ and pnpm 11.25.0.

```sh
pnpm install --prod --frozen-lockfile
API_KEY_SHA256=<digest> node dist-services/services/cloud.js
```

This is the API service of [cloud API](cloud-api.md): REST and MCP over HTTP with a key, which returns results and stores nothing. The command line, MCP server and API for the desktop app are `paint-cli`, installed with the app ([CLI](CLI.md)).

Source development scripts such as `pnpm dev`, `pnpm cloud` and `pnpm test` require the full source checkout. In this compiled archive, use the Node command above.

This package does not include a Node runtime or native desktop installer. `pnpm install` fetches the platform's native renderer dependency. Do not copy `node_modules` between operating systems.
