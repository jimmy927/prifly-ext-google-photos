# What the plugin assumes about photos.google.com

Written 2026-10-14, before the tools were coded. **Nothing below has been checked against a live,
signed-in photos.google.com yet.** Read "Live capture" first.

## Live capture: not done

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
| `photos.google.com` | The page (tokens), `/_/PhotosUi/data/batchexecute`, the `/people` page | unverified |
| `lh3.googleusercontent.com` | Thumbnails and originals: an item's base URL plus a size suffix | unverified for this road (the Picker API used the same host and suffixes) |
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

## The rpcids (all unverified)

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

The plugin uses `EzkLib` (search, recently added), `Z5xsfc`, `snAcKc` and `VrseUb`; the others in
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

## People (unverified, and not from GPTK)

GPTK has no people call, and no rpcid for face groups is known. `photos_people` therefore fetches
the page `https://photos.google.com/people` and reads the server-rendered data in it:

- `AF_initDataCallback({key: 'ds:N', hash: '…', data:[…], sideChannel: {}})` blocks hold the data.
- `AF_dataServiceRequests = {'ds:N': {id:'<rpcid>', request:[…]}}` names the rpcid and payload
  that produced each block, so the people rpcid can be learnt from this page alone; the plugin logs
  it (`people_rpc`) and returns it in the tool's answer.
- A person is taken to be an array whose `[0]` is a key (a string of 20+ characters without spaces),
  which holds an `lh3.googleusercontent.com` URL (the face) somewhere in its first two levels, and
  whose name is the first other short string. This is a guess; an empty answer means the guess is
  wrong, not that there are no people.

Search by person goes through text search: Google Photos search accepts a named person's name in
the query ("Anna kittens"), so `photos_search`'s `person` is put in front of the query text.
Unverified as well.

## Downloads

An item's base URL (`item[1][0]`, an `lh3.googleusercontent.com` URL) takes a size suffix, as with
the Picker API:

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
Image fetches from `*.googleusercontent.com` go on their own lane, `googleusercontent.com`, 1 s
apart and at most 600 an hour, since thumbnails are what the page itself loads by the dozen.

## Photo count for the status line

No source for the library's item count is known (GPTK's storage quota answer has bytes only), so
the status line says "Connected through <browser> · <address>" and leaves the count out until one
is found. Unverified.
