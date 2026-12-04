# dsh-command

English | [中文](./README.md)

[![test](https://github.com/Mikasa1124/dsh-command/actions/workflows/test.yml/badge.svg)](https://github.com/Mikasa1124/dsh-command/actions/workflows/test.yml)

The command palette for DeepSeek Harness (`Ctrl+Shift+P`). A single entry point with three capabilities:

1. **Execute built-in actions** — compact context, switch model, copy the workspace path, reload the front end; no menu hunting
2. **Invoke slash commands** — type `/plan`, `/goal`, `/export` directly instead of recalling them
3. **Locate and jump to messages** — search the last 30 turns of the current session; `Enter` scrolls to the target and highlights it (a supporting capability)

```
Ctrl+Shift+P  ────────────────────────────────────────────
  mig                                   3 hits in this session
  ─────────────────────────────────────────────────
  text  …searches messages, actions and slash commands; ↑↓ then Enter…
        You · this session
  cmd   /plan              Plan mode
  act   Compact context    inserts /compact
  act   Copy workspace     C:\Users\...\default-workspace
  ─────────────────────────────────────────────────
  Ctrl+Shift+P toggle   ↑↓ select   Enter run   Ctrl+Enter export
```

Actions and commands require no memorisation: an empty query ranks them by usage, `>` narrows to actions and commands, `#` narrows to message text.

Default hotkey **Ctrl+Shift+P**; `Ctrl+K` belongs to the platform's own session search and is not claimed by this plugin.

## Three ways to search

| Type | Result |
|---|---|
| `plugin` | message hits + actions + commands, all of them |
| `>compact` | actions and commands only (when message hits are in the way) |
| `#plugin` | message hits only, current session |

### It searches the last 30 turns, not what is on screen

The page only renders messages near the viewport, so the palette **asks the host**: the host reads `~/.dsh/sessions/<session>/session.v4.jsonl.zstd`, decompresses the tail, and builds a windowed index.

- **The window counts *your questions*, not messages**: walk back 30 real `user` messages from the end; everything after the 30th is in scope.
- Measured on one real session: **2787 stored records** (356 `user` + 2431 `assistant`), but only **200 actual turns**. **Per turn: min 1, median 8, mean 13.9, max 73 messages** — every tool call inside one reply is stored as its own `assistant` record.
- So the UI talks in **turns** (`turn 26 / 30 · segment 7 of that turn`); raw record counts stay in the debug log. People speak in turns; record counts are an implementation detail.
- Those 30 turns measured **464 records** (15.5 per turn). Assuming "30 turns = 60 messages" would shrink the window to about 4 turns.
- DSH also stores runtime metadata as `user/message` (`Current runtime context…`, `Time sampled while preparing turn…`, image sha256 lines, and the `This is an automatically generated checkpoint…` inserted by context compaction). These **do not count as a turn**; otherwise 156 metadata records would double the window — an early version did exactly that and turned 30 turns into 8.
- Only **this one session** is indexed — it cannot jump across sessions.
- The index advances zstd frame by frame, 1 MB at a time; while indexing, results are marked "indexing" and the query resumes automatically.
- Why only 30 turns: whole-session search plus jump needs hundreds of "load earlier" rounds and measured unusably slow. 30 turns is the compromise between "enough to find what you just said" and "fast enough to land".

### Jumping: squash-compare the whole row, then scrollIntoView

Hits carry a coordinate: `assistant · record 1864 / 2020`. On `Enter`:

1. **Squash both sides.** The host has raw Markdown (`| \`plugin\` | hit |`); the page has rendered plain text. Both go through `squash()` — strip every whitespace, punctuation, backtick and table pipe — then compare. That is the only reliable form.
2. **Match a whole row.** Enumerate row elements (`[class*=flowItem]`, `[class*=userRow]`, dropping nested duplicates), then look for the 120-character needle inside each row. The probe shrinks down to 24 characters and never degenerates into "accidentally matched something".
3. **Page backwards.** The list is "load earlier" paginated, so old messages are not in the DOM at all. On a miss it clicks "load earlier" repeatedly (capped at 40 batches; 30 turns can be ~400 records, ~15 rows per batch, so there is headroom; it stops when two consecutive batches add nothing). Each round **only compares the rows that just arrived** (`rowsBefore(pivot)`) and caches squashed row text in a `WeakMap`. It waits on a `MutationObserver`, not a fixed delay — an early version slept 700 ms per round, i.e. 42 s at 60 turns; now a round is typically 50–150 ms.
4. **Scroll.** `scrollIntoView({block:'center'})`, then measure `getBoundingClientRect()` to confirm it actually entered the viewport; if not, write `scrollTop`, then dispatch a synthetic `WheelEvent`, then retry `scrollIntoView` once.
5. **Mark.** A fixed-position yellow box plus a "record N" label drawn on `document.body`, fading after 2.6 s. It never touches the target element's own styles — a React re-render would wipe inline styles.

### How the session is identified (and what happens when it is wrong)

The page has no URL routing, so "which session is this" can only be inferred from the DOM: find `aria-current` / `data-active`, match its text against sidebar titles. Duplicate titles or a redesigned sidebar can pick the wrong one.

So every search request carries "the title the client believes" (`t=`), and the host reports the title it actually read:

- Mismatch → `sessionMismatch`, the UI says "probably searching the wrong session (the host reads 「…」)", and results from the wrong session are never presented as if they were right.
- Unknown session id → `sessionMissing`, polling stops instead of quietly searching whichever session is newest.

Title comparison uses only the first 12 squashed characters — sidebar titles are already truncated, so comparing the full string always fails.

#### Two traps already paid for (kept here so they are not paid again)

- **`[data-conversation-scroll]`'s `scrollTop` does not move.** It reports `scrollHeight`/`clientHeight` and looks like a scroll container, but it is the outer shell; the real scroller is an element inside it. So scrolling tries `scrollIntoView` first and `scrollTop` second.
- **`scrollHeight > clientHeight` does not mean it scrolls.** Visually hidden accessibility elements (`visuallyHidden`, `sr-only`) also pass the "assign and read back" test while scrolling them has no visual effect. Detecting the scroller therefore also requires `clientHeight ≥ 80` and a real bounding box.

Every jump appends one `reveal` line to `~/.dsh/dsh-command-diag.log` with `method` / `top` / `inView`, so it is obvious which step worked and whether it really landed in view.

**Cycle through hits:** `Alt+↓` / `Alt+↑` walk the hits **without closing the palette**. Press `Enter` when you see the right one.

**Empty query ranks by usage:** frequent actions float up (count + a boost for use within 24 h, stored in `localStorage.dshcUsage`).

## Installation

### For everyone else: use DSH's own plugin manager

Settings → Plugins → Install, and enter any of these (`dsh-plugin-manager` accepts four spec forms; underneath it is `pnpm add`):

| Enter | Meaning |
|---|---|
| `dsh-command` | npm package name (once published — the easiest path) |
| `github:Mikasa1124/dsh-command` | install straight from GitHub, no npm publish needed |
| `D:\path\to\dsh-command` | local directory, for development |
| `https://…/dsh-command-0.2.0.tgz` | tarball |

**Restart DSH afterwards** (the plugin tree is assembled at startup). Uninstall through the same plugin manager.

### Compatibility

Before installing, DSH runs `pnpm view <spec> name version engines peerDependencies` and refuses with `incompatible-version` when the ranges do not match. This package declares:

```json
"engines": { "node": ">=20.0.0" },
"peerDependencies": { "@deepseek-ai/dsh-app-boot": ">=0.2.0" }
```

Verified on DSH 0.2.x. The plugin depends on the host's session files (`~/.dsh/sessions/**/session.v4.jsonl.zstd`) and on the page DOM, so **a DOM redesign breaks jumping first**: search keeps working, landing may report that it cannot find the row, and it never silently jumps to the wrong place.

### Manual installation

```
git clone https://github.com/Mikasa1124/dsh-command.git
```

Copy the directory into the profile's `node_modules` and let its `dsh.bundle.patch` insert the plugin into the plugin graph (`node_modules/dsh-command` must be a **real copy**, not a symlink):

```
~/.dsh/profiles/desktop/node_modules/dsh-command/
  client.js            # the palette (browser side, build output)
  index.js             # host side: read session files, build index, run search
  package.json         # declares dsh.client + dsh.bundle.patch
  cordis.patch.yml     # - insert: [{ id: dsh-command, name: dsh-command }]
```

Any file change requires a **full restart**, not a page refresh: plugin bundles are served from versioned URLs (`?rev=`), a package whose rev does not match is rejected with `web boot: 1 entry did not activate`.

### Always quit the app before syncing

**Never overwrite files inside `node_modules/dsh-command/` while DSH is running.** They are watched: one write triggers a plugin-tree hot reload, and the built-in `dsh-desktop-host` reload path has a bug — it keeps calling `ctx.plugin()` on a destroyed context and throws `CordisError: cannot create effect on inactive context` (`INACTIVE_EFFECT`), killing the host process. After that every launch hangs with:

```
Error: desktop welcome: Web authentication failed
```

It looks like a plugin bug and is not: this plugin's host logs `host-routes-ready` normally every time; the overwrite is only the trigger.

That is why `sync.cjs` now hard-refuses: if the app is running it exits with code 2 and asks you to quit first. `--force` overrides (restart immediately afterwards); `--check` inspects without writing.

### Plugin "disappeared"? Check `bundles` first

DSH assembles the plugin tree only from the profile's `dsh.profile.bundles` (`dsh-app-boot/lib/index.js`: apply each bundle's `dsh.bundle.patch` in order, then the user patch layer). **A package can sit installed in `node_modules` with its dependency declared and still never load if it is not in `bundles`.**

DSH's own recovery path `sanitizeProfile()` resets that list to whatever packages the caller passes — third-party plugins get dropped with it, which looks like "the plugin is gone" when the switch was simply turned off. All three files (`cordis.yml`, `cordis.patch.yml`, `package.json`) are still in place.

```
node enable.cjs --check   # diagnose only: which installed packages are not enabled
node enable.cjs           # restore (refuses while the app runs, exit code 2)
```

The rule is not a hardcoded list but DSH's own: installed as a dependency, `package.json` declares `dsh.bundle.patch`, and the patch file exists → it belongs in `bundles`. A `package.json.bak-enable-<timestamp>` backup is written first.

### Provider config can be replaced at the same time

The recovery path also rewrites the profile's `cordis.patch.yml`. In one measured case the user's `company-dsh-plan` / `company-dsh-recharge` (Wetokens, 9 models each) vanished entirely, leaving a single `ym-code-pro`.

```
node restore-llm.cjs --check   # list what the richest backup would restore
node restore-llm.cjs           # write it back (refuses while running)
```

The script also checks whether each provider's `apiKeyEnv` resolves in `~/.dsh/.credentials.yaml` (`refs`) or the environment — a provider whose keys are gone still cannot connect after the config is restored, so re-enter keys in Settings first.

## Actions

| Input | What it does |
|---|---|
| `Compact context` | inserts `/compact` |
| `Clear context` | inserts `/clear` |
| `Switch model` | inserts `/model` |
| `Permissions` | inserts `/permissions` |
| `Focus input` | moves the caret to the input box |
| `Copy page URL` | copies the current Web GUI address |
| `Copy workspace path` | copies the working directory |
| `Reload client` | reloads the web front end (client changes take effect) |
| `Write a diagnostic` | appends one line to the diag log, confirming the plugin is alive |
| `Diagnose jump` | prints the conversation DOM chain and row counts |
| `Diagnose scroll` | lists candidate scroll containers and whether assignment reads back |
| `/plan` `/goal` `/export` `/file` | pass-through slash commands |

## Configuration

The window defaults to **30 turns** and accepts 5–200. Add `config` to the plugin entry in the profile's `cordis.patch.yml`:

```yaml
- insert:
    - id: dsh-command
      name: 'dsh-command'
      config:
        recentTurns: 60
```

> **A bigger window is slower.** Search widens with the turn count, and a jump needs more "load earlier" rounds before it lands.
> Past 60 turns, both "no match" messages append "configured for N turns; the more turns, the slower the jump".
> Measured: 30 turns = 464 records in this session; 200 turns would approach 3000.

The value is read **once at startup** (hot-reloading it easily desynchronises host and client). Restart DSH after changing it.

## Development

> `sync.cjs` / `enable.cjs` / `restore-llm.cjs` / `set-default-model.cjs` / `install-when-closed.mjs` are **the author's local maintenance scripts**. They operate on the concrete `~/.dsh/profiles/desktop` profile and are **not part of the npm package** (they are absent from `files`). If you installed from npm you never need them.

```
node build.cjs      # inline core.js into the template, emit client.js, syntax-check
node selftest.mjs   # assertions: matcher, host decoding, symbol integrity (anti ReferenceError)
node sync.cjs --check   # inspect without writing: compare sha1, validate JSON/YAML
node sync.cjs       # sync into the profile; refuses while the app runs (exit 2)
node install-when-closed.mjs   # run first, then quit DSH: syncs once it exits
node probe-load.cjs client.js  # run register + factory + apply in a fake browser
node probe-core.mjs             # matcher edges: CJK subsequence, aliases, mojibake, length caps
node probe-index.mjs            # index behaviour: append does not rebuild, shrink does, LRU cap
node probe-perf.mjs             # measured: index build time / cached query time
node rollback.cjs   # roll back to a known-bootable commit
```

The "no call to an undefined function" assertion in `selftest.mjs` is the safety net: dropping a function definition during a range replacement fails there instead of blowing up as `import failed` on your machine.

## License

MIT
