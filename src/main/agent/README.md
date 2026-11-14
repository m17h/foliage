# Main-process agent host

`index.ts` is the Electron adapter. `types.ts` defines the internal provider and
injected event sink, engine RPC invoker, and project-directory getter.
`claude.ts` has no Electron imports; it owns thread/turn/process lifecycles.
`discovery.ts` probes the user's installed CLI; `permissions.ts` owns approval
state; `engine-tools.ts` implements the in-process MCP tools (scene editing and play mode);
`mapping.ts` normalizes streamed messages and accounting.

## Tool definitions have a budget

Claude Code sends every loaded tool's description and JSON schema to the
model, so `tool-budget.test.ts` keeps each definition (as the engine MCP
server lists it, connection tools included) under 3,000 characters and all of
them under 60,000. Three things keep it there:

- `engine_reference(topics)` (`reference-tool.ts`, always loaded) serves the
  guide sections and the exact input fields of the tools with large inputs
  (`pixel-ops`, `character-edit`, `bake-settings`...), generated from the same
  zod schemas the tools validate with.
- `compactTool` (`compact-tools.ts`) sends big inputs loosely (an op list, an
  object with its field names) and checks the call against the full schema in
  the handler; a mistake is answered with what is allowed at that spot (the
  fields of that op, the op names), so a model recovers in one retry.
- `slimToolListing` drops JSON-Schema keywords that only bound sizes from the
  listing (string and list lengths, zod's ±2^53 integer range, `$schema`);
  calls are still validated against them.

The SDK defers MCP tools behind tool search when the CLI enables it
(`alwaysLoad` on the server or per tool overrides that, see `sdk.d.ts`); the
engine server leaves the default, except `engine_reference`.

## Sessions and permissions

Each accepted turn uses a new SDK `query` with streaming input and an explicit
`resume` session id on subsequent turns. Input stays open until the result so
permissions and in-process MCP retain their control transport. There is no idle
CLI process between turns. One turn per thread is accepted; sends while cleanup
is finishing are rejected as busy. Interrupted sessions can also be resumed.

SDK options: `cwd`, `pathToClaudeCodeExecutable`, `resume` (continuations only),
`model` (when selected), `abortController`, `includePartialMessages: true`,
`settingSources: ['user', 'project', 'local']`, `systemPrompt` using the
`claude_code` preset with all three shared guides appended, sanitized `env`,
`permissionMode`, `allowDangerouslySkipPermissions`, `canUseTool` (non-auto
modes), `mcpServers: { engine }`, `hooks.PreToolUse` with `onFailure: 'block'`,
and `spawnClaudeCodeProcess`.

The editor's `auto` means SDK `bypassPermissions`, **not** SDK `auto` (which
uses a classifier and can still ask). Other modes use SDK `default` plus a
PreToolUse hook: return `ask` for every action requiring consent, routing it
through `canUseTool` even if CLI settings or command safety heuristics would
otherwise auto-approve it. `accept-edits` is implemented by that hook so only
project-contained edits auto-approve. Read-only tools and engine tools don't
ask. Unknown tools ask conservatively. CLI/managed deny rules still apply.
`allow-always` remembers the exact tool name and serialized input in memory
for this thread only, not a broad command prefix or persistent user rule.

The SDK directly executes native paths. For npm JS entrypoints we substitute a
real `node` from PATH rather than accidentally using Electron as the runtime.
Windows npm `.cmd` shims resolve to their installed JS entrypoint; no command
shell is involved in discovery or launching. Child env omits `ELECTRON_*`,
injected Node startup options, and the enclosing Claude session marker.
The host neither manages credentials nor supplies API keys.

`auth status --json` retains only `loggedIn`; unsupported/indeterminate probes
produce `authenticated: null`. Success status caches for 15 seconds; failures
and failed turns invalidate the cache. Model aliases are the initial fallback;
the first initialized query upgrades them through SDK `supportedModels()`
without an additional model request or status-only CLI process.

Usage includes cached input tokens and model totals (including subagents).
SDK resumed totals are cumulative, so previous completed totals are subtracted.
Interrupted turns report null usage when aborted before a result; their
unreported spend can appear in the next completed turn's cumulative delta.

## Connections (optional outside services)

`types.ts` takes an optional `connections` dependency (`src/main/connections`).
When nothing is connected it returns null and the session is exactly as above:
no extra servers, tools or prompt text. When PixelLab is connected and enabled,
each turn gets:

- its guide paragraph appended to the system prompt;
- the remote MCP server (`type: 'http'`, `Authorization: Bearer …`, per-tool
  `always_ask`/`always_deny` policies) added with `query.setMcpServers()`
  after start and before the first message is released. Not in
  `options.mcpServers`: the SDK passes those to the CLI as a `--mcp-config`
  command-line argument, where other local processes could read the token;
- the engine tool `import_pixellab_art` (passed to `createEngineServer`);
- connection verdicts in the PreToolUse hook and `canUseTool`: free reads are
  allowed, spending asks (also in `auto`, which then gets a `canUseTool`)
  unless the user turned "Ask before using credits" off, sandbox/agent/chat
  tools are denied. "Allow for this conversation" on such a card covers that
  kind of call to that service for the thread.

Every event leaving the provider passes `connections.redact`, which replaces
any saved token in it.

## Verification

```sh
npx tsc --noEmit -p tsconfig.node.json
npx vitest run src/main/agent
node scripts/agent-smoke.mjs
node scripts/agent-smoke.mjs --live
```

The smoke script builds just the provider with Vite to the isolated
`.shots/build/agent-smoke-core` directory and imports it from plain Node. No
Electron process, dev server, TypeScript JS API, or default build output is used.
Without `--live` it only builds/import-checks, consuming no model quota.
With `--live` it uses the real local CLI and subscription, model alias `haiku`,
a fake engine RPC, and a temporary project folder for five turns:

1. Remember a codeword; answer one line.
2. Recall the codeword using `resume`.
3. Call `mcp__engine__describe_scene`; receive `Smoke Meadow`.
4. Interrupt after the first text delta.
5. Write `smoke.txt` in `ask` mode: deny once, retry, allow, verify file bytes.

All five passed on Windows with installed CLI 2.1.322. Normalized events are
printed (session id redacted), not raw SDK/auth messages or stderr. The temp
project is deleted after shutdown; Claude's normal persisted session remains
in the user's own CLI storage. Unit tests never issue live model requests.
macOS/Linux paths and process groups are implemented but not live-tested here.
