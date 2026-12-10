# Experiments ("Try it separately")

Written 2026-12-10 (BUILD-PLAN 4k). The owner: "make it easy to use, easy to see when it's working,
and easy to go back and forth from that work and the main game and of course it needs to be easy to
merge it into the main game. Or maybe a user just likes part of what the try it separately thread did,
they should be able to only bring in the parts they want." The word is **experiment**.

## What the user sees

- **Start:** "Try separately" by the message box (before sending), or "Move to an experiment" on a
  conversation. Claude may suggest one before a big change (`suggest_experiment`: a card with "Try
  separately" and "Go on in my game"); the user decides. "Try separately ▾" can make two or three
  versions of the same request to compare.
- **While it works:** a flask on the conversation's tab and a bar at the top of its chat ("Works in a
  copy of your game"); a switch in the title bar, in the style of World / Plan / Controls:
  `My game | Night version ▾`, the experiment's segment flowing while Claude works in it. One click
  goes between them; both can be played and edited. The user keeps working on their game meanwhile.
- **Bring into my game:** a full-size screen that lists what changed in plain words, grouped:
  Objects ("Moon added", "Lanterns: brighter"), Art (before and after pictures), Code and settings
  (files, entries). Everything is checked; unchecking leaves a part out. A part the user also changed
  in their game meanwhile is marked "You changed this too" and they choose: keep theirs or use the
  experiment's. When code is involved, parts were left out, or both changed the same thing, Claude
  finishes the merge in a new conversation of the real game (the 4j overlap check then covers it
  like any conversation). One "Undo" puts the whole bring-in back.
- **After:** keep it for later, or throw it away (asks first). Several experiments of one idea live
  side by side in the switch's menu; switching between them is how they are compared.
- **Never lost:** an experiment is a folder in the app's user data with its own `experiment.json`; it
  survives restarts and crashes. Throwing away moves the copy to the system trash.

## The hard part: a live editor for the copy

Claude's engine tools act on a live editor. While the user looks at, edits and plays their real
game, the experiment's conversation needs a live editor of the copy, and two editors must never
write the same project.

**Decision: editor hosts.** Every project a conversation works in has exactly one live editor, its
host: the main window when it shows that project, otherwise a hidden **editor host process**, a
second Foliage started in host mode (`FOLIAGE_EDITOR_HOST=<pipe>`, `src/main/experiments/host-*.ts`).
One registry in main (`hosts.ts`) knows which host has which project.

- A whole process, not a second window in this one: the main process is built around one window
  and one open project (project service, watcher, game server, live numbers, local engine methods
  such as `game.check` and `editor.capture`: 26 modules). A host process is an ordinary Foliage
  that opened the copy, so all of that is right in it with no change. Its window is never shown
  (off-screen, no taskbar entry, drawing at full speed like the quiet screenshot runs); it has its
  own Chromium profile (`<userData>/experiments/.host-profile-<n>`) and shares the rest of the
  user data (motion packs, my effects). It runs no Claude.
- **One agent host** (this process) still runs every conversation, so the AI panel shows them all
  and they keep knowing about each other (4j). A conversation has its own folder (`cwd`): the game,
  or its experiment's copy. Its engine calls carry that folder (`EngineCallIdentity.project`), and
  `engine-rpc.ts` hands a call for a project the main window does not show to its host (over a
  local pipe, JSON lines; stop and time-outs cancel it there too). Gates are per folder: replies in
  different copies don't wait for each other, and each copy has its own game to test.
- A host is started when a conversation of a project not in view starts a reply (in parallel with
  Claude's first thinking), opens that project, and quits after five minutes without work. At most
  three; a fourth waits for one to be free.
- **Switching** what the main window shows: the main window saves, the host that had the target
  saves and lets it go, the main window opens it behind the loading box, and when a conversation
  still works in the project it left, a host takes that one. Engine calls for either project wait
  during the move (never answered by a half-open editor). Restore points, undo of replies and the
  conversation list follow the conversation's folder, not the window: the AI panel always shows the
  real game's conversations ("home"), whichever is in view.
- What the editor changed for a reply (the reply report of 4j) comes from the host that ran it:
  each host reports the files it wrote stamped with the reply; the hand edits are those the user
  made while the folder was in view.

## Copies

`<userData>/experiments/<project key>/<id>/game/` (never in the project, not in git), next to
restore points. Making one: the editor saves, a restore point of the real game is taken and pinned
(it is the **base** of the three-way merge: never pruned while the experiment lives), then every
file it lists is copied with `COPYFILE_FICLONE` (copy-on-write on APFS, ReFS and Btrfs, a plain copy
elsewhere) and checked against the restore point. Left out like restore points: `node_modules`,
build output, `.git`, `.foliage` (rewritten on open), temp files.

## Merging

Three-way, against the base (`shared/experiments/merge.ts`, pure and tested):

- Scenes: object by object (added, removed, changed; a changed object is described by what moved:
  "moved", "turned", "bigger", "brighter", "new color", "Wander: speed 2 → 4"), the scene's settings
  key by key (sky, fog, light, weather...), layers by id.
- Other JSON documents (controls, Tuning, UI documents, materials, boards): entry by entry (top-level
  keys; lists of things with ids by id).
- Everything else whole: pictures with before and after, code and text with its lines changed.
- A part is "both" when the user's game changed the same object, entry or file since the base: it
  is marked, and "Keep mine" is the default until the user picks the experiment's.
- Applying starts from the real game as it is now and puts in only the chosen parts, so nothing the
  user did meanwhile is touched outside them. Restore points before and after make it one undo.

## Measured

See the BUILD-PLAN log line of 2026-12-10 (memory of a host process, switch times).
