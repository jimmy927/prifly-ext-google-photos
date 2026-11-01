# What the plugin assumes about photos.google.com

Written 2026-10-14, before the tools were coded, and corrected the same day after the first live
check (next section). What that check did not cover is still marked unverified.

## Live check, 2026-10-14 (plugin installed, reader's signed-in library)

Confirmed:

- `photos_recent`, `photos_search` ("cat") and `photos_albums` work: `EzkLib` (search and recently
  added), `Z5xsfc`, and the response positions this file gives for them are right.
- Item base URLs (`item[1][0]`) are on **`photos.fife.usercontent.google.com/pw/…`**, not
  `lh3.googleusercontent.com`. Every search thumbnail failed with "google-photos does not declare
  photos.fife.usercontent.google.com under helper.sites" until the host was added to the manifest.
  Downloads (`=d`, `=w…-h…`, `=dv`) add a suffix to the same base URL, so they go to that host too.
- `photos_people` returned 2 entries, which were the accounts the library is shared with (the reader,
  unnamed, and their partner, named by an e-mail address), not face groups; the library has many
  face groups. The log's `people_rpc` had `rpcids: ""`: the `/people` page's HTML has no
  `AF_dataServiceRequests` naming a face-groups rpcid. See "People" for what changed.

Calls the fixing agent made while fixing this (through the installed plugin's tools):

| Call | Answer |
|---|---|
| `photos_api {rpcid: "EzkLib", payload: ["cat", null, null], sourcePath: "/search/cat"}` | 6 items; each `item[1][0]` is `https://photos.fife.usercontent.google.com/pw/AP1Gcz…`, `[1][1]`/`[1][2]` width/height, `[2]` taken ms, `[5]` uploaded ms, `[6]` `["AF1Qip…"]` (the owner's 32-character account key, the same key the `/people` page listed as the unnamed entry), extras object last. Next page id `""` (no more). |
| `photos_api {rpcid: "yQelMe", payload: [null, null, null, [[1, null, 1]]], sourcePath: "/people"}` | Not sent: `yQelMe` was not on the installed plugin's read-only list, and that prifly could not show a confirm card. (Sent later the same day from build e75b413, which had it on the list: see "Live check of the face groups".) |

## Live check of the face groups, 2026-10-14 (installed build e75b413)

`photos_people` answered "yQelMe answered a list of 2, with 0 face-group entries": the call worked,
the parser looked at the wrong depth. Calls made then, all through `photos_api` (read-only list):

| Call | Answer |
|---|---|
| `yQelMe`, `[null, null, null, [[1, null, 1]]]`, `/people` | 173 kB: `[token, [[1, groups]]]`, the named groups first, ordered by `group[1][4]` descending. **Verified.** |
| `yQelMe`, `[<that token>, null, null, [[1, null, 1]]]`, `/people` | 74 kB: a new token and the next groups (unnamed ones). **Paging verified.** |
| `EzkLib`, `["_c<groupKey>", null, null]`, `/search/_c<groupKey>` (for two groups) | Hundreds of items for both, largely the same: **not** a face-group filter (a guess at an old `/search/_c…` URL form). Not used. |
| `EzkLib`, `["Adolf Engelbrecht", null, null]`, `/search/Adolf%20Engelbrecht` | 5 items, next page `""`; that group's `group[1][3]` was 4. **Search by a group's name verified**; the count is approximate. |

## Live capture before the plugin was installed: not done

The brief asked for one paced live call per rpcid through `api.helper.fetch` against the reader's
signed-in browser. That could not be done from where this was written:

- `api.helper` exists only inside an extension that prifly has loaded. The agent that wrote this
  plugin runs outside prifly and has no tool that reaches the Helper.
- No installed extension declares `photos.google.com` in `helper.sites` (only LinkedIn, Instagram
  and Messenger do), so no existing tool could make the call either.
- The page's JS bundles are only served to a signed-in page, which is behind the same Helper.

So every rpcid, payload and response shape here is taken from one published source and marked
**unverified**: Google Photos Toolkit (GPTK, `github.com/xob0t/Google-Photos-Toolkit`, `main` as of
2026-10-14, files `src/api/api.ts`, `src/api/parser.ts`, `src/windowGlobalData.ts`). GPTK is a
userscript that runs inside photos.google.com and makes these exact calls, so the shapes are those
the web client used at some recent point; they may have moved since.

The live check to do once the plugin is installed and the Helper is paired, one call each, in this
order, with `photos_api` (all reads, all on the read-only allowlist):

1. Any tool call: does the page fetch give `at`, `f.sid` and `bl` (see "Tokens")?
2. `photos_api {rpcid: "EzkLib", payload: ["kittens", null, null]}`: does `[0]` hold items?
3. `photos_api {rpcid: "EzkLib", payload: ["", [[4, "ra", 0, 0]], null]}`: recently added.
4. `photos_api {rpcid: "Z5xsfc", payload: [null, null, null, null, 1, null, null, 50, [2], 5]}`.
5. `photos_api {rpcid: "VrseUb", payload: ["<a media key from 2>", null, null, null, null]}`.
6. `photos_people` (reads the `/people` page, see "People").
7. One `photos_download` of one item, original and resized.

Correct this file and `rpc.ts` / `parse.ts` with what comes back; the tool code should not need to
change.

## Hosts

| Host | What | Status |
|---|---|---|
| `photos.google.com` | The page (tokens), `/_/PhotosUi/data/batchexecute`, the `/people` page | confirmed live |
| `photos.fife.usercontent.google.com` | Thumbnails and downloads: an item's base URL (`/pw/…`) plus a size suffix | confirmed live as the base URL host (2026-10-14); fetching through it is unverified until the manifest change is installed |
| `lh3.googleusercontent.com` | The same, in older answers (GPTK's fixtures); account and face avatars | kept; not seen in a live item answer |
| `video-downloads.googleusercontent.com` | Where a video's `=dv` URL may redirect | guessed, unverified |

A signed-out `photos.google.com` redirects to `accounts.google.com` (sign-in) or to
`www.google.com/photos/about/` (marketing). Neither is in `helper.sites`, and the page is fetched
with `redirect: "manual"`, so a redirect comes back as a 3xx or an opaque status 0 instead of being
followed. Both are taken as signed out.

## Tokens (the page HTML)

`GET https://photos.google.com/` with the browser's cookies. The HTML holds
`window.WIZ_global_data = {...}`; the plugin reads these keys from it with a regex per key
(`"KEY":"value"`), never by evaluating the script:

| Key | Becomes | Needed |
|---|---|---|
| `SNlM0e` | `at` (XSRF token, form field) | yes; missing means signed out |
| `FdrFJe` | `f.sid` (query) | yes |
| `cfb2h` | `bl` (build label, query) | yes |
| `eptZe` | the path prefix, normally `/_/PhotosUi/` | no; default `/_/PhotosUi/` |
| `oPEP7c` | the signed-in address | no; shown in the status line when present |
| `Dbw5Ud` | `rapt` (query) | no; sent only when present |

Tokens are kept in memory and read again after a 401, a 400 or a signed-out answer (once per call).

## batchexecute request

```
POST https://photos.google.com/_/PhotosUi/data/batchexecute
     ?rpcids=<rpcid>&source-path=%2F&f.sid=<f.sid>&bl=<bl>&pageId=none&rt=c[&rapt=<rapt>]
content-type: application/x-www-form-urlencoded;charset=UTF-8

f.req=<urlencoded JSON>&at=<urlencoded at>&
```

`f.req` is `[[[rpcid, JSON.stringify(payload), null, "generic"]]]`: the payload is JSON inside a
JSON string. (GPTK, `makeApiRequest`.)

## batchexecute response

With `rt=c`:

```
)]}'

<length>
[["wrb.fr","<rpcid>","<payload as a JSON string>",null,null,null,"generic"],["di",123],["af.httprm",123,"…",4]]
<length>
[["e",4,null,null,456]]
```

- The `)]}'` line is an anti-JSON-hijacking prefix and is dropped.
- Each chunk is a decimal length line followed by a JSON array. The length's unit (bytes or
  UTF-16 units) is not relied on: the plugin finds the end of each JSON array by matching brackets
  outside strings.
- The `wrb.fr` entry for the rpcid carries the answer as a string at `[2]`, parsed a second time.
  A null `[2]` with an array at `[5]` (e.g. `[3]`) is Google refusing the call; the number is
  reported as the error code.
- GPTK itself only splits on newlines and takes the first line containing `wrb.fr`; the plugin's
  parser accepts that layout too (no lengths).

## The rpcids

Payload and response paths are GPTK's. "item" below is the common media item shape:

```
item = [mediaKey, [baseUrl, width, height, …], takenMs, dedupKey, tzOffsetMs, uploadedMs, …, extras]
extras = item.at(-1): an object keyed by numbers; 76647426 → [durationMs] marks a video
```

| Use | rpcid | Payload | Response |
|---|---|---|---|
| Search by text | `EzkLib` | `[query, null, pageId]` | `[0]` items, `[1]` next page id |
| Recently added (by upload) | `EzkLib` | `["", [[4, "ra", 0, 0]], pageId]` | as search |
| Library by date taken | `lcxiM` | `[pageId, timestampMs, pageSize, null, 1, source]` | `[0]` items, `[1]` next page, `[2]` last timestamp |
| Albums | `Z5xsfc` | `[pageId, null, null, null, 1, null, null, pageSize, [2], 5]` | `[0]` albums, `[1]` next page. album: `[0]` key, `[1][0]` cover URL, `.at(-1)[72930366]`: `[1]` title, `[3]` item count, `[4]` shared, `[5]` auth key |
| Album items | `snAcKc` | `[albumKey, pageId, null, authKey]` | `[1]` items, `[2]` next page, `[3][1]` title |
| Item info + download URL | `VrseUb` | `[mediaKey, null, authKey, null, albumKey]` | `[0]` item, `[1]` download URL, `[7]` original download URL, `[12]` thumb |
| Item info, extended | `fDcn4b` | `[mediaKey, 1, authKey, null, 1]` | `[0][2]` file name, `[0][5]` size |
| Several items' info | `EWgK9e` | see GPTK `getBatchMediaInfo` | `[0][1]` list |
| Storage quota | `EzwWhf` | `[]` | `[6][0]` used, `[6][1]` available |
| Shared links | `F2A0H` | `[pageId, null, 2, null, 3]` | `[0]` links |
| Trash (list) | `zy0IHe` | `[pageId]` | `[0]` items |
| Partner sharing (list) | `e9T5je` | `[pageId, null, …]` | items |
| Face groups | `yQelMe` | `[pageToken, null, null, [[1, null, 1]]]` | `[0]` next page token, `[1][0][1]` groups; see "People" (not from GPTK) |

`EzkLib`, `Z5xsfc` and `yQelMe` are confirmed live (see "Live check" and "Live check of the face
groups"); the rest stay unverified.
The plugin uses `EzkLib` (search, recently added), `Z5xsfc`, `snAcKc`, `VrseUb` and `yQelMe`; the others in
the table are on `photos_api`'s read-only allowlist (`READ_ONLY` in `rpc.ts`). GPTK's locked-folder
list, `nMFwOc` `[pageId]`, only reads too, but is left off the allowlist so the reader confirms
before a session looks into the locked folder.

### Writes GPTK knows (never called by the plugin; `photos_api` confirms first)

`XwAOJf` trash / restore, `ycV3Nd` remove from album, `OXvT9d` create album, `E1Cajb` add to album,
`laUYf` add to shared album, `QD9nKf` album order, `Ftfh0` favourite, `w7TP3c` archive, `StLnCe` /
`Pp2Xxe` locked folder, `pLFTfd` make a download (zip) link, `yCLA7` / `dnv2s` download token,
`LjmOue` remove from shared album, `V8RKJ` / `Es7fke` save shared to library, `EtUHOe` location,
`DaSgWe` date, `AQNOFd` description, `swbisb` match by hash. None of these was called while
writing the plugin. `photos_upload` calls `swbisb`, `mdpdU` (not in GPTK; see "Uploads") and
`E1Cajb`/`laUYf`, after the reader confirms its card.

## People (face groups verified live 2026-10-14)

GPTK has no people call. The first version read the `/people` page's server-rendered data; live,
that page held only the accounts the library is shared with, in a block no rpcid names (see "Live
check"). The face groups are loaded by an rpc after the page loads.

**The rpcid.** The web client's rpc table, as published in
`github.com/tnc1997/dart-google-photos-internal-api-client`
(`lib/src/common/constants/rpc_id.dart`, which names each rpcid by its service method), has:

| rpcid | Method |
|---|---|
| `yQelMe` | `PhotosClusteringDataService.PhotosWebReadUserClusters` |
| `sCpehe` | `PhotosClusteringDataService.PhotosReadClustersById` |
| `KMcZaf` | `PhotosClusteringDataService.PhotosAddOrRemoveItemsFromClusters` (a write) |
| `aZ9C3e` | `PhotosUserSuggestionDataService.PhotosGetMergeClustersSuggestions` |
| `eNG3nf` | `PhotosFeService.PhotosReadActorsById` (accounts, not faces) |

The same table names `EzkLib` PhotosSearchItems, `Z5xsfc` PhotosGetUserCollections and `VrseUb`
PhotosGetOneUpItem, which matches what GPTK and the live check found, so the names are trusted.
`yQelMe` and `sCpehe` are reads by their names and are on `photos_api`'s read-only list.

**The request** (verified live 2026-10-14): `yQelMe`, `source-path=/people`, payload
`[pageToken, null, null, [[1, null, 1]]]`, `pageToken` null for the first page. The payload is the
one a captured request sent (`github.com/clearminds/album-print-flow`,
`_fetch_batchexecute_yqelme`, from a HAR); putting the previous answer's `[0]` in its first slot
gives the next page (tried live once: a different token and different groups came back). What
`[[1, null, 1]]` means is unknown.

**The answer** (verified live 2026-10-14):

```
[nextPageToken, [[1, [group, group, …]]], …]
group = [
  [groupKey, [ownerId, n]],                     // groupKey "AF1Qip…" (~39 chars); ownerId the account's numeric id
  [thumbUrl, null, tsMs, approxCount, rank, name?],  // thumbUrl on photos.fife.usercontent.google.com/pw/…
  1, 1,
  [[coverMediaKey] | null, null, birthdaySec?, null, 1, score],
  null, null,
  [2, 1] (named) | [2] (unnamed),
  null × 6, 1,
]
```

- `group[0][0]` is the key; `group[1][5]` the name, **absent** in an unnamed group (its `[1]` has
  5 entries) and `group[4][0]` is then null too.
- `group[1][3]` tracks the item count but is not exact: "Adolf Engelbrecht" had 4 there, and a
  search for that name found 5. The tool says "about N items".
- `group[1][4]` orders the list (descending): named groups came first on page 1, unnamed ones on
  page 2. `group[4][2]` looked like a birthday in seconds and is not read.
- Not seen: the last page's token. The parser takes `""`, null or a missing `[0]` as "no more".

**How `photos_people` reads it** (`tools-read.ts` `readFaceGroups`, `parse.ts` `parseFaceGroups`):

1. `yQelMe` page by page until `limit` groups, an empty token, or 3 pages (each call paced like
   every other). Groups are read at `[1][0][1]`; only when that holds none, every `[1][i][1]` is
   tried. An entry counts only with an `AF1Qip`-style key at `[0][0]` and a picture URL at `[1][0]`.
   Every group read is kept for the session (`Photos.people`), for `photos_search`'s `person`.
2. If page 1 gives no face groups (refused, an error status other than 429, or nothing in that
   shape), it reads the `/people` page and takes people only from `AF_initDataCallback` blocks
   that `AF_dataServiceRequests` says a face-groups rpcid (`yQelMe`, `sCpehe`) produced: first in
   `yQelMe`'s shape, else with the older loose guess (`parsePeople`: an array whose `[0]` is a key
   and that holds a face URL; an entry named by an e-mail address is an account and never listed).
3. If still none, the answer names what it saw and ends with the `photos_api` call for the raw
   `yQelMe` answer.

### Search by person

`photos_search`'s `person` is a name or a face-group key:

- **A name** goes in front of the query text ("Anna kittens"); when a group read this session has
  that name (any case), its own spelling is used. Search by a group's name is **verified live**
  (above).
- **A key** of a named group becomes that group's name, from the groups `photos_people` read, or
  read on the spot with `yQelMe` (page by page, until the key is found, at most 3 pages).
- **A key of an unnamed group** is refused with the reason: there is nothing to search by.

**Unverified / unknown: a call that lists one face group's items.** No published source has one:
GPTK has no people calls, and the web client's rpc table (tnc1997, above) names no "items of a
cluster" method; `sCpehe` (`PhotosReadClustersById`) by its name reads clusters, not their items,
and was not tried. The `/search/_c<groupKey>` form was tried live as `EzkLib` text and does not
filter (see the live check). The likeliest place is `EzkLib` with a filter tuple in the payload's
second slot, as recently added (`[[4, "ra", 0, 0]]`) and favourites (`[[5, "8", 0, 9]]`) use, but
its form for a face group is unknown. To find it: open a person's page on photos.google.com with
DevTools' network tab and read the `batchexecute` request it sends (or that page's
`AF_dataServiceRequests`). Until then an unnamed group cannot be searched.

## Downloads

An item's base URL (`item[1][0]`, live a `photos.fife.usercontent.google.com/pw/…` URL; an
`lh3.googleusercontent.com` URL in older answers) takes a size suffix, as with the Picker API. The
suffixes on the fife host are unverified live; public fife links take the same `=w…-h…` and `=s0`
forms:

| Suffix | Gives |
|---|---|
| `=d` | the original photo bytes (with EXIF) |
| `=dv` | the video |
| `=w<W>-h<H>` | a JPEG/WebP scaled to fit W x H |
| `=w256-h256-c` | a cropped square, used for search thumbnails |

The bytes come back through the Helper as base64 (`bodyBase64`). Videos can be large; they are
listed but not downloaded unless asked.

## Pacing

All calls to `photos.google.com` share the Helper lane `photos.google.com`: 3 s apart (plus up to
30 % jitter) and at most 120 an hour, set with `helper.pace` and enforced again inside the plugin.
Image fetches, from `photos.fife.usercontent.google.com` and `*.googleusercontent.com` alike, go on
their own lane, `googleusercontent.com` (a lane is a name, not a host), 1 s apart and at most 600 an
hour, since thumbnails are what the page itself loads by the dozen.

An upload's bytes (the start and each chunk, to `/_/upload/uploadmedia/interactive`) go on a lane of
their own, `photos.google.com upload`, 1 s apart and at most 300 an hour, again enforced inside the
plugin too, so a big file's chunks never use up the hour's 120 rpcs. The rpcs an upload makes
(`swbisb` once per call, `mdpdU` once per file, `E1Cajb`/`laUYf` once per call with an album) stay
on the `photos.google.com` lane with every other rpc.

## Uploads (`photos_upload`): unverified live

**Sources.** Google Photos Toolkit has **no upload**: its `src/api/api.ts` (`main` at `6db9ab3`,
fetched 2026-11-01) has `getRemoteMatchesByHash` (`swbisb`, L171-186) and the album adds
(`addItemsToAlbum` `E1Cajb` L334-352, `addItemsToSharedAlbum` `laUYf` L354-372), and no
`mdpdU` and no upload endpoint. The only public source for the upload itself is photos-mcp
(`github.com/benjamin-di/google-photos-mcp`, `HEAD` `4c63ea7`, PyPI `google-photos-mcp` 0.12.12):
`docs/PAYLOADS.md` "Uploads", `src/photos_mcp/upload.py` and `GoogleTransport.upload_bytes` in
`transport.py`, recorded from photos.google.com's "Import photos from your computer" (2026-10,
build `boq_photosuiserver_20261019`, one small PNG). Everything below is that recording; none of it
has been sent from this plugin.

1. **Already there?** `swbisb` with `[[sha1_base64, …], null, 3, 0]` (GPTK and photos-mcp agree),
   the SHA-1 in standard padded base64. The answer is `[]`, or `[[[hash, [media_key, [thumb, w, h,
   …], taken, dedup_key, tz, uploaded, …]], …]]` (GPTK's `swbisb.json` fixture has this shape).
   A file whose hash is there is not uploaded; the plugin sends all of a call's hashes in one
   `swbisb` (GPTK sends several; photos-mcp one).
2. **Start:** `POST https://photos.google.com/_/upload/uploadmedia/interactive?authuser=0`, no `at`
   token, headers `x-goog-hash: sha1=<b64>`, `x-goog-upload-protocol: resumable`,
   `x-goog-upload-file-name` (non-ASCII as `_`), `x-goog-upload-header-content-length: <size>`,
   `x-goog-upload-command: start`, `content-type: application/x-www-form-urlencoded;charset=UTF-8`.
   The body is a protobuf: `08 02 10 01 18 01 20 01 38 <size varint> 40 01` (fields 1-4 and 8
   meaning unknown, field 7 the size). The answer: `200`, `x-goog-upload-status: active`,
   `x-goog-upload-url` (the same path plus `upload_id` and `upload_protocol=resumable`),
   `x-goog-upload-chunk-granularity: 262144`. The plugin refuses an upload URL off that path.
3. **Bytes:** `POST` to that URL, `x-goog-hash` and `x-goog-upload-file-name` again,
   `x-goog-upload-offset`, `x-goog-upload-command: upload` (or `upload, finalize` for the last),
   `content-type: application/x-www-form-urlencoded;charset=utf-8`, 16 MiB chunks. The last answers
   `x-goog-upload-status: final` and the **upload token** as its body (base64 text, ~490 characters
   for the recorded file). Nothing is in the library yet; a chunk is never sent twice.
4. **Commit:** `mdpdU` with `[[[upload_token, file_name, modified_ms, 2, 2]]]` (the trailing 2s are
   the web app's, meaning unknown; `modified_ms` is the file's mtime, as the app sends
   `File.lastModified`; Google uses the file's EXIF date when it has one). The answer is
   `[[[upload_token, record, 0]]]` with `record[0]` the new media key. A write: sent once, never
   again, even after a 400 or a lost answer, and a failure says it may have gone through.
5. **Album:** `E1Cajb` `[[keys], album_key]`, or `laUYf` for a shared album (GPTK), once for all the
   call's items. The album must be one `photos_albums` listed, by key or exact title.

**Unverified, and how a live check would settle it.** (a) The shapes above against today's build.
(b) That the Helper sees the upload's response headers (`x-goog-upload-url`, `-status`): its
`fetch` runs in the extension's service worker with host permission for photos.google.com, where
CORS does not hide headers, and returns every header (`prifly-helper` `src/commands/fetch.ts`), but
this has not been seen. (c) That a 16 MiB chunk (about 22 MB of base64 in one Helper frame) goes
through the Helper's WebSocket; the host accepts frames up to 64 MB from the browser, and nothing
caps what it sends, but nothing that large has been sent. (d) Quality: the original bytes are
sent; whether Google keeps them at "Original quality" or "Storage saver" follows the account's
upload-size setting, as for the web app (not checked). The smallest live check is
`photos_upload {paths: ["<a small JPEG>"]}`, confirmed by the reader, then `photos_recent`.

The binary bodies need nothing new: `HelperFetchRequest.bodyBase64` (extension-api v0.7.0) is
decoded to bytes by the Helper before its `fetch` (`prifly-helper` `src/commands/fetch.ts`, L124).

## Photo count for the status line

No source for the library's item count is known (GPTK's storage quota answer has bytes only), so
the status line says "Connected through <browser> · <address>" and leaves the count out until one
is found. Unverified.
