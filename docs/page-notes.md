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
| `photos_api {rpcid: "yQelMe", payload: [null, null, null, [[1, null, 1]]], sourcePath: "/people"}` | Not sent: `yQelMe` was not on the installed plugin's read-only list, and that prifly could not show a confirm card. **So the face-groups call is still unverified live.** |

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
| Face groups | `yQelMe` | `[null, null, null, [[1, null, 1]]]` | unknown; see "People" (not from GPTK) |

`EzkLib` and `Z5xsfc` are confirmed live (see "Live check"); the rest stay unverified.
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
writing the plugin.

## People (face-groups rpcid unverified live)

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

**The payload** `[null, null, null, [[1, null, 1]]]` is the one a captured request sent
(`github.com/clearminds/album-print-flow`, `_fetch_batchexecute_yqelme`, from a HAR); its answer
there held `photos.fife.usercontent.google.com` URLs each followed by `null` and a 13-digit ms
timestamp. No source documents the answer's layout, and none says what the payload's fields mean
(paging included), so the plugin reads one answer only.

**How `photos_people` reads it** (`tools-read.ts`, `parse.ts` `parsePeople`):

1. `yQelMe` with that payload, `source-path=/people`. A face group is taken to be an array whose
   `[0]` is a key (20+ characters of `[A-Za-z0-9_-]`) that holds a face URL (on
   `lh*.googleusercontent.com` or `photos.fife.usercontent.google.com`) in its first two levels;
   its name is the first other short string. Media items (`[key, [url, w, h, …], takenMs, …]`) are
   skipped. An entry named by an e-mail address is an account, and so is every entry in the same
   list as one (live, the unnamed reader sat beside the partner's address): accounts are never
   listed as people.
2. If that gives no face groups (refused, an error status other than 429, or nothing plausible),
   it reads the `/people` page and takes people only from `AF_initDataCallback` blocks that
   `AF_dataServiceRequests` says a face-groups rpcid (`yQelMe`, `sCpehe`) produced.
3. If still none, the answer names what it saw: `yQelMe`'s outcome (the answer's outline and how
   many face-group and account entries it held, or the error), every page block with its rpcid and
   counts, and which face-groups rpcids the page's text names (inline JS included). It ends with
   the `photos_api` call to see the raw `yQelMe` answer.

To verify once the new version is installed: run `photos_people`; if it lists no face groups, run
the `photos_api` call it suggests and correct `peoplePayload` / `parsePeople` with what comes back.

Search by person goes through text search: Google Photos search accepts a named person's name in
the query ("Anna kittens"), so `photos_search`'s `person` is put in front of the query text.
Unverified as well.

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

## Photo count for the status line

No source for the library's item count is known (GPTK's storage quota answer has bytes only), so
the status line says "Connected through <browser> · <address>" and leaves the count out until one
is found. Unverified.
