# Main-process agent host

`index.ts` is the Electron adapter. `types.ts` defines the internal provider and
injected event sink, engine RPC invoker, and project-directory getter.
`host.ts` has no Electron imports; it owns thread/turn/process lifecycles.
`discovery.ts` probes the user's installed CLI; `permissions.ts` owns approval
state; `engine-tools.ts` implements the in-process MCP tools (scene editing and play mode);
`mapping.ts` normalizes streamed messages and accounting.

## Codex integration status

The chat picker supports Claude Code and experimental Codex editor turns. The main
process opens a Codex app-server on demand. Scripted automation must have a scripted
peer and cannot fall through to a subscription turn.

- `codex-profile.ts` uses one Codex home under Electron user data. Account checks,
  browser sign-in, sign-out, model discovery and turns use that same profile. The CLI
  handles credentials and the callback. Never copy auth files or log sign-in URLs.
- A stable working folder keyed by project and conversation keeps game configuration
  outside the CLI. Editor calls still target the project or experiment through the host.
  Check the recorded folder with `thread/read` before resuming. Some clients
  restore a default environment on resume. Clear it and re-read before sending.
- The picker blocks switching during a reply or save, or when messages are queued.
  The next message can include the recent text approved in the preview. Scenario 50
  exercises both directions, starting without Claude and restoring a model.

- `host.ts` owns each local thread, its current provider, permission grants, project or
  experiment directory, editor calls, game lease and before/after checkpoints. An active
  reply or a pending checkpoint prevents a switch. An accepted switch starts a fresh
  session. Saved records without a provider are Claude conversations.
- `codex-rpc.ts` handles stdio and bidirectional requests. `codex-session.ts` checks ChatGPT
  sign-in, configuration, folder, provider, approval policy, sandbox, empty environments,
  feature flags, hooks and server inventory for new and resumed threads. Incomplete
  results stop setup before prompting. `codex-turn.ts` accepts only
  dynamic editor calls for the active thread and turn. `codex-tools.ts` uses the same
  Zod inputs and handlers as the engine MCP server. Provider IDs never authorize a restore.
  For usage, the client reports thread totals and the last step. On resume, subtract
  the history before the first step and ignore duplicate or regressing totals.
- `codex-files.ts` gives Codex and its sub-agents the game's files (next section).
- The host loads local programs (Blender) with their guide, tools and decisions. What a program changes is listed and recorded as for
  Claude. It checks parsed editor inputs through the same
  `ThreadPermissions` as Claude before running a handler. Stop, disconnection and premature
  completion cancel pending approvals. Native permission requests remain unsupported.
- `scripted-codex.ts` stands in for the app server in UI scenario 48. Run
  `npm run test:ui -- --only "Codex scripted reply"` for an actual edit, disk save and undo.
  Scenario 49 requests a conversion with 3D tools missing. Declining the download
  must dismiss the Codex approval and leave the tools absent. Neither scenario needs
  a model or a Codex installation.
- **Settings → AI accounts → Check editor tools** opens an ephemeral thread in the
  Foliage profile. The check has neither a model-turn RPC nor an editor callback.
  A separate developer check can inspect an existing terminal profile with
  `FOLIAGE_CODEX_PREFLIGHT=1` and
  `npx vitest run src/main/agent/codex-install.test.ts --maxWorkers=4`. That check
  first discovers configured servers, then disables each in a second process.
  The editor does not use the terminal profile.

### What each AI is told

`turn-guide.ts` builds a reply's instructions for both providers: the engine guide, when
to use sub-agents, and the experiment's note. Codex also gets the game's AGENTS.md and
CLAUDE.md (at most 32 KB each) as text, because it runs outside the project, and a section on what
its tools are called. Claude Code reads the project's notes itself.

### Files for Codex

Codex's own shell and file tools stay off: they know nothing of locks, permission modes or
Undo. Foliage offers `find_files`, `search_files`, `read_file`, `write_file`, `edit_file` and
`delete_file` instead (`codex-files.ts`). `file-writes.ts` holds what happens around every
write, for Claude's hooks and these tools alike: locks, held files, the reply's record, the
file and type checks. Change it there, never for one provider.

- They go by Claude's tool names (`Write`, `MultiEdit`...) in permissions, chat and the
  reply's record. `Delete` is always asked about except in Full auto, and uses the system trash.
- A path is followed to the real file first. Outside the game folder, version history,
  dependencies, `.foliage` and other programs' folders are never written. Both providers'
  file tools refuse folders no restore point covers, where Undo couldn't help (next section).
- A change is worked out before the user is asked and again right before writing. Replacing
  a whole file requires having read all of its current version. The last comparison and the
  replacement happen in the file's turn (`project/write-turn.ts`), shared with the editor's saves.
- Search and file name patterns run with a time limit, since some would never end.
- A sub-agent is told of the user's hand edits for itself. The main AI still hears of them.
- `thread/resume` can't add tools, so the session keeps a hash of its tool names (`tools` in
  the `session` event). When they differ, the next message starts a fresh session with a
  short recap of what was said to Codex.

### What Undo covers

`project/folders.ts` decides for restore points, the check after commands and both
providers' file tools, so they always agree.

- Dependencies, caches and version history are never saved.
- `build`, `dist`, `out`, `bin`, `obj` and `target` are saved like any other folder, up to
  5,000 files or 200 MB each. In a bigger one, files saved before it grew are still
  followed one by one, and the chat says that new ones are not covered.
- A restore point knows which paths it can tell about. Compare two only through
  `comparable`: what one of them never listed is unknown, not deleted. Restore points from
  before output folders were saved have no `skipped` list.

### Commands, web, packages and services for Codex

- **Commands** (`commands.ts`, `run_command`): PowerShell on Windows, the login shell on
  macOS. They go by Claude Code's names, so approvals, locks, the file check and Undo are
  the same. Stop, the time limit and the end of the command end everything it started,
  also when the parent is gone (a Windows job object, a process group on macOS).
- **Web**: Codex's own search (`web_search: live`), shown in chat like Claude's.
- **Packages** (`package-tool.ts`, both providers): `install_packages` runs npm's installer
  library (`project/packages.ts`) without Node on the computer. Names from the public
  registry only, no install scripts. It asks first except in Full auto. `package.json`
  alone never starts a download: Play fetches missing packages only if the user agreed to
  them on this computer (`approved.json` beside the download cache), and otherwise says so.
- **Connected services** (`service-tools.ts`): Codex finds and calls PixelLab's tools
  through `find_service_tools` and `use_service_tool`, with the same spending approvals as
  Claude. The token stays in Foliage's main process.

### Sub-agents

Both providers can split a big task. `sub-agent` events carry each one's name and state
(working, done, failed, stopped). The chat counts them above the composer while the reply
runs and keeps the list in the reply's details. Their own steps are not listed. Starting
them asks first except in Full auto. They share the reply's turn, so locks, checkpoints,
Stop and Undo cover their edits.

- **Claude** uses its own `Agent` tool. Sub-agents run in the background by default, so
  Claude Code reports a result while they still work. `host.ts` keeps the reply open until
  none is left and Claude has read their reports. They don't inherit the appended system
  prompt. A `SubagentStart` hook gives them the guide.
- **Codex** has its own multi-agent features, but with 0.177.1 those sub-agents get no
  dynamic tools, so they can't reach the editor. They stay disabled. Foliage offers
  `run_sub_agents` instead: up to six ephemeral threads on the reply's client, each
  checked like the conversation's own thread, with the same tools and no way to start
  more. The call returns when all have ended.

`FOLIAGE_CLAUDE_LOCAL=1 npx vitest run src/main/agent/claude-local.test.ts --maxWorkers=1`
runs the installed Claude Code against a synthetic service on loopback, without sign-in or
tokens. The Codex equivalent is in `codex-local.test.ts` (below).

### Live subscription checks

Run `node scripts/provider-bench.mjs` for a dry run. Each live command requires
`FOLIAGE_LIVE_AGENT=1` and `--yes`. The developer build makes a disposable 3D
project with temporary settings and conversation history. For Codex it uses
Foliage's existing sign-in, never the terminal profile. Browser sign-in remains
in Settings → AI accounts. No automatic login or fallback is attempted.

- `node scripts/provider-bench.mjs --yes --check-only` reports account readiness
  without submitting a prompt.
- Add `--claude-only` instead of `--check-only` to run two real Claude turns,
  separated by a hand edit and application restarts.
- With `--yes` alone the test sends three real turns, Claude → Codex → Claude,
  staging the recent conversation with each switch. It checks the provider and
  conversation after restart, reads the saved scene after each edit and undoes
  the last reply after one more restart. The previous bytes must match exactly.

The test prints counts and timings. It discards local test files. Each provider
may retain its own session history. Normal scripted UI runs cannot select the
live Codex profile. Use scenario 50 to check the visible handoff dialog.

### Testing the installed client without a subscription turn

Set `FOLIAGE_CODEX_LOCAL=1` for
`npx vitest run src/main/agent/codex-local.test.ts --maxWorkers=4`. This opt-in test uses
the installed CLI with a temporary home and project, synthetic sign-in and a mock
Responses endpoint on loopback. The test confirms the fixture provider before sending
any synthetic prompt. It checks that a global instruction file blocks the turn. With
that file removed it compares the function list with the editor definitions, requests
a scene description, tries an unavailable command and patch in the temporary project,
then verifies the reply and total usage. It resumes in a fresh process and checks
for previous context and the usage of just the new reply. No credentials or real project are needed.

On Windows with Codex 0.177.1, `unified_exec` still reported enabled, but with
`shell_tool` off and no thread environments the client rejected both native calls.
The client also advertised a question tool that the host declines. Recheck other
client versions, models, resumed sessions and macOS before assuming the same behavior.
Codex can still load a global AGENTS.md with a zero project document budget.
Keep the instruction check even with an isolated profile. Browser sign-in completion
and a live subscription edit require separate, explicit verification.
See [the provider criteria](../../../docs/design/2026-12-11-finish-and-share.md#codex-and-claude).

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

Every engine tool is in the prompt from the first turn. Claude Code's tool
search is on by default (`ENABLE_TOOL_SEARCH` unset) and defers every MCP
tool, whatever the size; the engine server is created with `alwaysLoad: true`
(the SDK sets `_meta['anthropic/alwaysLoad']` on each tool). Claude Code also
drops, without telling the model, any tool whose input schema is not valid
JSON Schema 2020-12: zod tuples are listed in the draft-07 form, so
`slimSchema` rewrites `items: [..]` as `prefixItems`, and the budget test
checks every listed schema. The budget counts what the model reads (name,
description, input schema), not `_meta`.

Big jobs are one call: `create_entity` `entities` and `update_entity`
`updates` (`scene.batch`, one undo step, ids the caller chooses),
`place_objects` (2D too: kit items, sheets, images; rule-based scatter with
`avoid`), `model_to_pixel_art` `models`, `search_motion` with a list and
`use`, `play_game` with `input`/`watch`/`capture`/`stop` (`play-test.ts`).
`engine_reference({ question })` answers with the matching sections
(`reference-search.ts`).

One tool per job, not one per variation: the model chooses better among
fewer tools, so closely related actions share a tool and a field picks the
variation. `play_game` starts, tests, acts on the running game (`mode:
"running"`: input, picture, full report; `pause`, `pick` and a paused
picture from elsewhere with `view`, engine_reference("pause")) or stops it (`mode: "stop"`);
`update_entity` `fromGame` makes where an object is in the paused game its start;
`describe_scene` with `ids` returns entities in full; `check_game_code` with
`behaviors` lists the behaviors; `pixel_create` with `source` imports;
`pixel_draw` takes draw, fix and structure ops and `undo`/`redo`;
`pixel_view` gives facts (`info`), the craft review (`check`) or pictures;
`pixel_export` with `parts` hands art to layered characters;
`model_to_pixel_art` with `recipe` changes a bake; `baked_pixel_art` looks
at or touches up a bake; `read_board` lists (no board) or opens (`show`)
boards; `view_character` with `facts` describes in words. Fields that do not
fit the chosen variation are refused with what it takes, never ignored.
Tools are never hidden behind on-demand loading (the model then concludes
a tool is missing); merging is how the count goes down.

## Sessions and permissions

Each accepted turn uses a new SDK `query` with streaming input and an explicit
`resume` session id on subsequent turns. Input stays open until the result so
permissions and in-process MCP retain their control transport. There is no idle
CLI process between turns. One turn per thread; a send right after one waits for
its process to close. Interrupted sessions can also be resumed, and so can those
of an earlier run of the app (`AgentSendRequest.resume`); when Claude Code no
longer has the session the same message starts a new one, and the chat says so.

Several threads run at the same time (at most 8): see "Several conversations".

A message can join the turn in progress (`steer`): it is yielded into the open
input with `priority: 'next'` and a uuid, Claude Code folds it in between two
steps and, with `--replay-user-messages`, echoes it when it is read (`steer`
event, `read`). One that crosses the result on its way keeps the turn open for a
second result; one never read is reported `missed` and the panel queues it.
The queue itself lives in the panel (store/agent.ts).

`effort` is the SDK option of the same name; each model's levels come with
`supportedModels()` (`AgentModelOption.efforts`).

## Several conversations

`conversations.ts` follows what every conversation is doing (what was asked, its
step, its plan, the files and objects it changed) and tells the others: with
their next message (`<other-conversations>`), in the middle of a reply (added to
a tool result when one starts, finishes or writes a plan), and on request (the
`other_conversations` tool). It also keeps them apart:

- the first change to a file or object another working conversation changed in
  its current reply is refused once, saying who and why; the same call goes
  through the next time. Claude Code's own check (a file changed since it was
  read) covers the rest;
- engine calls of two replies never overlap (`EngineGate`), so every edit is
  stamped for the right reply;
- the running game is one conversation's test at a time (`GameLease`): until it
  stops the game, ends its reply or leaves it alone for 20 s;
- a conversation can't open another scene while one works in the open scene.

The same task twice: whoever started first keeps it. The later conversation is
told so, hands over what its request adds (`other_conversations({to, message})`,
pushed into the first one's reply like a steer; `relay` event) and does the rest.

The user's hand edits reach every working conversation within about two seconds
(`agent:userEdits`, told with the next tool result); a change to the same object
or file is held until they were read.

Changing the same thing anyway puts conversations in a group (`together` event;
any number may join, groups that meet become one). Working in the same scene is
not sharing, changing the same object in it is. When all of a group are done the
panel starts a fresh conversation that checks the result as a whole
(renderer `store/agent-together.ts`, prompt in `shared/agent-review.ts`): it
compares with the shared files as they were before any of them
(`review-files.ts`, `.foliage/review/`), fixes small clashes, and asks the user
when the requests contradict each other. A check is never part of a group, so
checks can't start checks. It waits for the user after a stop, an error or a
restart, or when they turned automatic checks off (the panel's More menu).

A failing check or play test names code others are in the middle of. Undo stays
per reply: files only another conversation changed are left alone, files both
changed are offered (`reply-ledger.ts`, reason `conversation`). Restoring still
waits until no conversation works.

### Experiments

A conversation of an experiment (`AgentSendRequest.experiment`) works in the
experiment's copy of the game: its `cwd`, its restore points and reply ledger
are the copy's, and every engine call carries the folder
(`EngineCallIdentity.project`). `engine-rpc.ts` hands a call for a folder the
window does not show to that folder's hidden editor host
(`main/experiments/hosts.ts`), a second Foliage in host mode that runs no
Claude. The engine gate and the game lease are per folder, so replies in
different copies never wait for each other; conversations only hear about
others in the same folder. Going between the game and its experiments keeps
every conversation (only another game stops them); the conversation list and
`getProjectDir` are the game's ("home") whichever is in view. Restore and undo
of a reply made in a copy name the experiment (`AgentRestoreRequest.experiment`).
A reply whose editor was (also) a host reports the files every editor wrote
stamped with it (`experiments:replyWrites`) instead of the window's own record.

`conversation-store.ts` keeps the conversations in
`<userData>/conversations/<project key>/` (never in the project); what a record
holds is the panel's business (renderer `store/agent-persist.ts`).

SDK options: `cwd`, `pathToClaudeCodeExecutable`, `resume` (continuations only),
`model` and `effort` (when selected), `abortController`, `includePartialMessages: true`,
`systemPrompt` using the `claude_code` preset with the guide appended, and
the isolation options of `session-options.ts`: `settingSources: ['user',
'project', 'local']` (the user's login, provider and model settings and the
project's CLAUDE.md/AGENTS.md), `strictMcpConfig` (only our servers),
`settings` (claude.ai connectors off, synced plugins and skills hidden, the
user's enabled plugins off for this session) and `env` with
`ENABLE_CLAUDEAI_MCP_SERVERS=false`;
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

Sign-in (`claude-login.ts`): "Sign in with Claude" (chat panel and Settings › AI accounts)
runs Claude Code's own `claude auth login --claudeai` with piped output and no window.
Claude Code opens claude.ai and keeps the sign-in; Foliage reads only the sign-in page's
address from its output (kept in the main process, for "Open again") and whether the CLI
knows the command (an older one gets the out-of-date message). When the page shows a code
instead of returning by itself, the user pastes it and it goes straight to the CLI's prompt.
Cancel, closing the screen, quitting and a 10-minute limit end the process. Success is
confirmed with `auth status` before the panel changes.

Usage includes cached input tokens and model totals (including subagents).
SDK resumed totals are cumulative, so previous completed totals are subtracted.
Interrupted turns report null usage when aborted before a result; their
unreported spend can appear in the next completed turn's cumulative delta.

## Restore points ("Undo Claude's changes")

`checkpoints.ts` saves the project's own files before every turn (the
renderer writes all pending editor edits first, `store/flush-editor.ts`) and,
from the renderer, after it (`agent:saveCheckpoint`, once the edits Claude
made through engine tools are written). Contents are content-addressed and
deduplicated in `<userData>/checkpoints/<project key>/`: outside the project,
so Claude's commands can't delete them and a git or synced project does not
grow. Dependency/build folders, `.git`, the engine reference and temp files
are left out; files over 64 MB are listed but not copied (never deleted
without the system trash). The newest 40 are kept, fewer past 2 GB.

Undoing a reply restores only the files that differ between its before and
after checkpoints, after saving the project as it is (that save is the
"Bring them back" point). Files changed again since are listed in the
confirmation (`laterEdits`). Refused while any turn runs; a send waits for a
restore in progress. The editor shows the result through the file watcher.

### Reviewing a completed reply

For Claude and Codex, `agent:reviewReply` compares the same two checkpoints and
uses the same ledger scope as Undo. The renderer flushes pending edits before
each comparison. The checkpoint queue keeps both snapshots available during
the read. Review creates no restore point and runs no provider turn.
`reply-review.ts` reads the current files and flags uncertain authorship.
`shared/reply-diff.ts` uses experiment parts to identify changes and compares
the current values to the **end** of the reply. A hand edit that restored the
original value still counts as a later edit.

Preview limits are 100 files (scenes first), 2 MiB per version, 16 MiB total,
500 parts and 1,200 fields. PNG previews allow up to 256 KiB each and 1 MiB in
total. Unavailable content and omitted results are reported in the dialog.
Related changes come from exact paths in the saved JSON, including document-relative
sprite and pixel paths. The review also matches declared behavior names, direct
game file calls and unambiguous local module imports in the reviewed files. It
does not run game code. Matching is best effort. Scripts that compute a path,
aliases and skipped inputs can hide real dependencies.
Use the original restore plan and its stale check for whole-file Undo.

Selective rejection is narrower. `shared/reply-choices.ts` checks the original
values and limits selection to independent properties on existing objects.
`apply-reply-choices.ts` confirms the open scene, saved revision and ownership
again before applying one editor undo group. The preview is disposable.
If the author, revision or selected value changed, refresh the review.

For larger changes, the main process can make a copy from the current
checkpoint and substitute the earlier bytes of files owned by this reply.
It refuses mixed ownership and stale versions. No choices are checked when
opening the comparison. Bringing changes in uses the normal experiment merge
and undo. A fresh comparison checks both projects before applying a selection.

### Project history

Manual saves and agent checkpoints share the content store. World thumbnails
are optional. They are associated with the hash of the saved scene and can
be absent for inactive editors. Opening a version as an experiment copies
the historical blobs, checking their hashes. The current project supplies
the merge base. Missing historical bytes must stop creation. Bring into my
game remains the path for choosing what to restore.

## The file check after commands

`file-check-hook.ts` checks a project file Claude wrote with Write/Edit;
`shell-file-check.ts` does the same for files a command changed: a
PreToolUse hook lists the files the editor reads (size and time only) before
Bash/PowerShell, the PostToolUse (and PostToolUseFailure) hook lists them
again and checks the new or different ones. BashOutput compares with the list
after the previous command, so background jobs are checked too.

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
