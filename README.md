# prifly-ext-google-photos

A prifly extension that gives sessions the photos the reader picks in Google
Photos, through the [Picker API](https://developers.google.com/photos/picker).
Since 2025-03-31 the Library API shows an app only what it created, so the
reader chooses the photos in Google's own page and the plugin drives that
session: create, open, poll, list, download, delete.

It asks for one scope, `photospicker.mediaitems.readonly`, which reads only the
items the reader picks.

## What it gives

- **`mcp__prifly__photos_pick`**, a tool every session sees. It opens the
  picker in the reader's browser and waits (up to the picker's own time-out,
  about half an hour). It returns one line per saved file,
  `path · WxH · taken 2026-09-14 · image/jpeg`, or `No photos were picked.`
  when the picker times out or the reader closes it. While it waits, a chip
  "Pick photos in your browser…" is on that session's banner, with "Open the
  picker again" and "Cancel the pick".

  | Argument | Meaning |
  |---|---|
  | `dir` | Absolute folder to save into. Left out, the session's scratchpad. A `google-photos-<pick>/` folder is made in it. |
  | `max` | Most photos the reader may pick, 1 to 2000, default 20. |
  | `account` | Which Google account (its address), default the first with the scope. |
  | `videos` | Download videos too (`=dv`); otherwise they are only listed. |
  | `original` | Full-size originals (`=d`); otherwise JPEG scaled to fit 2048 px (`=w2048-h2048`). |

- **"From Google Photos…"** in the launcher. It starts a session at once, whose
  first prompt says photos are being picked; when the reader has picked, their
  paths are sent into the session (`api.prompt`). Those files are kept in the
  extension's folder, `picks/<pick>/`, and picks older than 7 days are removed
  when the extension starts.

With no connection holding the scope, the pick asks Google for it
(`api.connections.signIn`) on the first Google connection, or connects an
account if there is none. A grant Google ended ends the pick with
"Google Photos needs you to sign in again: click Sign in again on … in Vault →
Connections", and the pick is not retried. An HTTP error from the API comes back
as its status and Google's own message. The Picker session is always deleted and
the chip always cleared.

## What it needs from prifly

- `api.connections.fetch` allowing `*.googleusercontent.com` for Google tokens:
  the photos are downloaded from `lh3.googleusercontent.com`, and the token
  never leaves the host.
- `api.openUrl(url)` and `ctx.scratchpad` (`@prifly/extension-api` v0.2.0).
  Both are used only where `api.features` has "open-url" and "tool-scratchpad".
  Without `openUrl`, or when it answers `false`, the chip's link is the way in
  (the chip says so, and so does the tool when nothing is picked). `scratchpad`
  is read only when `dir` is not given, and it throws when prifly cannot find
  the folder: without the feature, or on a throw, and without `dir`, the tool
  refuses with a message.

## What is where

| File | What it is |
|---|---|
| `prifly-extension.json` | The manifest: the Google connection and its one scope, and the launcher |
| `index.ts` | What prifly imports: `activate` (registers the tool and the chip's actions, prunes old picks), `choices`, `launch`, `launched` |
| `tool.ts` | The `photos_pick` tool: arguments, where the files go |
| `pick.ts` | One pick end to end: account, session, browser, chip, poll, download, clean-up |
| `picker.ts` | The Picker API over an injected `fetch`: create, poll (honours `pollInterval`, `timeoutIn`, `expireTime`), list, delete; the clock is injectable |
| `account.ts` | Chooses the connection, asks for the scope, wraps `connections.fetch` |
| `download.ts` | Size suffixes, file names (`<nn>-<name>.<ext>`), writing |
| `waiting.ts` | The banner chip |
| `launch.ts` | The launcher: its rows, the prompt, the pick that `launched` runs |
| `store.ts` | Pruning `picks/` |
| `runtime.ts` | What the module keeps while active; the injectable clock and ids |
| `test/fake-api.ts` | The template's fake `api`, extended with the "open-url" and "tool-scratchpad" features (`openUrl` opens or refuses, a scratchpad getter that can throw), a prompt recorder and `act` for chip actions |
| `test/fake-picker.ts` | A fake Google (photospicker and lh3) and a fake clock |
| `test/rig.ts` | Activates the extension against the fakes in a temp folder |
| `test/*.test.ts` | Tests of the Picker client, the tool and the launcher |

## Checks

`bun test`, `bun run typecheck` and `bun run check` (biome: 500 lines per
file, 120 per function, cognitive complexity 15, no `any`, no `!`).

## Try it in prifly

Link the folder into the extensions folder and enable it in the Extensions
dialog; a linked extension is your own checkout, never updated by prifly.

```sh
ln -s ~/src/prifly-ext-google-photos ~/.local/share/prifly/extensions/google-photos
```

Then call `photos_pick` from a session, or choose "From Google Photos…" in the
launcher. The first pick shows Google's consent screen for the one scope.

`bun.lock` is committed: prifly installs a cloned extension with
`bun install --frozen-lockfile --production --ignore-scripts`.

## License and contributing

Source-available under the Functional Source License 1.1 with an Apache 2.0 future license (`LICENSE.md`): use it, change it and fix it freely, but not to offer a competing product. Each version becomes Apache 2.0 two years after its release.

Pull requests are welcome. Before one can be merged, its author signs the contributor agreement (`CLA.md`), which assigns the copyright in the contribution to The Startup Factory AB; the CLA bot asks for it on the pull request.
