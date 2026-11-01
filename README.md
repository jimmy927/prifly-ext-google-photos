# prifly-ext-google-photos

A prifly extension that gives sessions the reader's own Google Photos library as tools. There is no
public API for a whole library any more (since 2025-03-31 the Library API shows an app only what it
created), so the plugin reads photos.google.com's internal API the way the web client does: through
the prifly Helper (`api.helper.fetch`), in the reader's own signed-in browser, with its cookies.
It has no launcher, chips or flags, and asks for no Google connection.

Ask any session "find my kitten photos from last summer and download the best three": it calls
`photos_search`, looks at the thumbnails, and calls `photos_download` with the keys it chose. The
files land in the session's scratchpad.

## The tools

All of them run at once and read; none changes the library, except `photos_upload` and
`photos_api` with an rpcid off its read-only list, each of which the reader confirms on a card
first (`api.confirm`).

| Tool | What it does |
|---|---|
| `photos_search` | Text search, as the search box does (`query`), optionally with a `person`, a name or a named face group's key from `photos_people` (the group's name is put in front of the text; an unnamed group is refused, since no call that lists one group's items is known) and a `from` / `to` day range (filtered by day taken). Returns media keys, dates, sizes, and saves a 256 px square thumbnail of each to `<scratchpad>/google-photos/thumbs/`. At most 3 pages. |
| `photos_recent` | What was added since the last call, by upload time. The first call lists the most recently added and sets the cursor; the cursor is kept in `state.json` in the extension's folder. |
| `photos_people` | The people and pets Google Photos grouped faces into (key, name or "(no name)", approximate item count), read with the face-groups rpc (`yQelMe`, up to `limit`, at most 3 pages), else from `/people` page data a face-groups rpcid produced. Never the accounts the library is shared with; when it finds nothing it names what it saw. |
| `photos_albums` | The albums (key, title, count, shared), or with `album` the items of one. |
| `photos_download` | Items by key as files: originals (`=d`) by default, or resized to fit `size` px (`=w<size>-h<size>`); videos (`=dv`) only with `videos: true`. Into `<scratchpad>/google-photos/` unless `dir` is given. A key no tool listed is looked up once (`VrseUb`). |
| `photos_api` | Any rpcid with a payload, answered raw. The rpcids known to only read (`READ_ONLY` in `rpc.ts`) run at once; any other is shown on a confirm card with its payload and sent only on Confirm. Cancel answers "Not done: you cancelled". |
| `photos_upload` | Local files (`paths`, absolute; JPEG, PNG, GIF, WebP, HEIC/HEIF, and MP4/MOV/M4V/WebM video; at most 50, each at most 200 MB, told by extension and first bytes) into the reader's own library as they are, and into an album `photos_albums` listed when `album` (its key or exact title) is given. A bad path, type, count or album is refused before anything is asked. The card lists each file's name and size, the library's account and the album; Cancel answers exactly "Not done: you cancelled" and sends nothing. Then one `swbisb` (files already there are not sent again), per file a resumable upload on its own lane and one `mdpdU` commit, sent once and never again, and one album add. The answer gives each file's new media key or why it failed; a sign-in or pacing failure stops the rest. Unverified live: `docs/page-notes.md`, "Uploads". |

A signed-out browser (a redirect from the page, Google's sign-in page, a page without tokens, or a
second 401) makes every tool answer: "Google Photos is not signed in in their browser (Chrome 154).
Ask the reader to sign in to Google Photos at https://photos.google.com in that browser, then try
again." An unpaired Helper is said the same way.

The session instructions prifly adds to every session are in `prompt.md`: the library is read-only
for the session, downloads go to the scratchpad, writes only through `photos_upload` and
`photos_api`, only when the reader asked and only on their confirm, and never loop over the whole
library.

## How it talks to Google Photos

- The tokens come from the page's HTML, read once with one `GET https://photos.google.com/`:
  `WIZ_global_data`'s `SNlM0e` (`at`), `FdrFJe` (`f.sid`) and `cfb2h` (`bl`). They are read again
  after a 400 or 401, and a read-only call is then sent once more; a call that may write is never
  sent twice.
- Without a scratchpad, `photos_search` saves thumbnails in the extension's folder, `thumbs/`,
  where they are not cleared.
- Each call is `POST /_/PhotosUi/data/batchexecute?rpcids=…&f.sid=…&bl=…&rt=c` with
  `f.req=[[[rpcid, JSON.stringify(payload), null, "generic"]]]&at=…`. The answer's `)]}'` prefix is
  dropped, its length-prefixed chunks are read by bracket matching, and the `wrb.fr` entry's payload
  string is parsed again.
- Pace: every call to photos.google.com goes through one lane, at least 3 s apart and at most 120
  an hour (`helper.pace`, and again in `pacer.ts`, which refuses the 121st call in an hour rather
  than queueing it). Pictures (from `photos.fife.usercontent.google.com` and `*.googleusercontent.com`) have their own lane, 1 s apart, 600 an
  hour. An upload's bytes have a third, `photos.google.com upload`, 1 s apart, 300 an hour; its
  rpcs (`swbisb`, `mdpdU`, the album add) share the first.
- An upload's bytes go to the Helper as `bodyBase64` (16 MiB a request), which it sends as bytes.
- The status line in Settings → Extensions (`api.status`) says "Connected through Chrome 154 ·
  ada@example.com", "Signed out: sign in to Google Photos in Chrome 154" or "Not connected: pair the
  prifly Helper…". A change between connected and not shows at once; other changes at most every
  15 minutes.

The rpcids, payloads and answer shapes are in `docs/page-notes.md`. Most come from Google Photos
Toolkit; search, recently added, albums, face groups (`yQelMe`, with paging) and search by a
person's name were confirmed live on 2026-10-14, and the notes mark what is still unverified.

## What is where

| File | What it is |
|---|---|
| `prifly-extension.json` | The manifest: `helper.sites` (photos.google.com and the picture hosts) and `prompt` |
| `prompt.md` | The session instructions |
| `index.ts` | What prifly imports: `activate` |
| `tools.ts` | The seven tools' names, descriptions and schemas |
| `tools-read.ts` | `photos_search`, `photos_recent`, `photos_people`, `photos_albums` |
| `tools-write.ts` | `photos_download` and `photos_api` (with its confirm) |
| `tools-upload.ts` | `photos_upload`: the checks, its confirm card, the per-file flow |
| `upload.ts` | The upload's pure parts: formats, the resumable requests, `swbisb` and `mdpdU` |
| `photos.ts` | Tokens, one paced call at a time, sign-in detection, the items the tools have listed |
| `batchexecute.ts` | The request and answer framing |
| `page.ts` | Reading the page HTML: tokens, `AF_initDataCallback`, `AF_dataServiceRequests` |
| `parse.ts` | Items, pages, albums, item info, people |
| `rpc.ts` | The rpcids, their payloads, the read-only allowlist and the known writes |
| `helper.ts` | The only module that touches `api.helper` |
| `pacer.ts` | The plugin's own pace |
| `status.ts` | The status line |
| `files.ts` | Size suffixes, file names, writing pictures |
| `state.ts` | `state.json`: `photos_recent`'s cursor |
| `args.ts` | Tool arguments and where files go |
| `test/` | Fakes of `api` and `api.helper` (the upload endpoint included), and tests of the framing, parsing, tools, uploads, sign-in, pacing and manifest |

## Checks

`bun test`, `bun run typecheck` and `bun run check` (biome: 500 lines per file, 120 per function,
cognitive complexity 15, no `any`, no `!`).

## Try it in prifly

It needs `@prifly/extension-api` v0.6.0 (`api.confirm`, `api.status`), the prifly Helper installed
and paired (Settings → Browser Helper), and Google Photos signed in in that browser. Link the folder
into the extensions folder and enable it in the Extensions dialog; a linked extension is your own
checkout, never updated by prifly.

```sh
ln -s ~/src/prifly-ext-google-photos ~/.local/share/prifly/extensions/google-photos
```

`bun.lock` is committed: prifly installs a cloned extension with
`bun install --frozen-lockfile --production --ignore-scripts`.

## License and contributing

Source-available under the Functional Source License 1.1 with an Apache 2.0 future license (`LICENSE.md`): use it, change it and fix it freely, but not to offer a competing product. Each version becomes Apache 2.0 two years after its release.

Pull requests are welcome. Before one can be merged, its author signs the contributor agreement (`CLA.md`), which assigns the copyright in the contribution to The Startup Factory AB; the CLA bot asks for it on the pull request.
