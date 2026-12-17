# Robloxie Secret Santa API contract

Local base URL is `http://127.0.0.1:8000`. The React development origin is `http://localhost:5173`. Send `Content-Type: application/json` on requests with a JSON body. Send `Authorization: Bearer <access_token>` on all group requests. The token from login expires after 30 minutes.

The API sends `Cache-Control: no-store`, including on authentication and assignment errors. Keep tokens and private response bodies out of logs and application-managed caches. On **401**, discard the expired or invalid token and sign in again. Refresh group details after a join, draw, or dropout, and clear any displayed recipient as soon as the group reports `needs_repair` or the assignment endpoint returns **409**.

## Account endpoints

| Request | JSON body | Success |
| --- | --- | --- |
| `POST /signup` | `{"name":"Asha Rao","email":"asha@example.com","password":"DemoSanta!2026"}` | **201** with `{"id":"<user UUID>","name":"Asha Rao","email":"asha@example.com"}` |
| `POST /login` | `{"email":"asha@example.com","password":"DemoSanta!2026"}` | **200** with `{"access_token":"<JWT>","token_type":"bearer","expires_in":1800}` |
| `GET /me` | No body. Send the bearer token. | **200** with the profile and avatar fields below |
| `PATCH /me` | JSON with `name`, `avatar`, or both | **200** with the saved profile |
| `PUT /me/avatar/photo` | Multipart with `file` and optional `name` and `avatar_fallback` | **200** with the saved profile and a new `avatar_url` |
| `DELETE /me/avatar/photo` | No body | **200** with the saved profile and restored preset |
| `GET /media/avatars/{key}` | No body. Send the account owner's bearer token. | **200** with sanitized `image/png` bytes |
| `POST /logout` | No body. Send the session's bearer token. | **204** with an empty body. That token now returns **401**. |

### Profile and avatar formats

`GET /me`, `PATCH /me`, and both photo mutations return the same profile shape.

```json
{
  "id": "2c057ae45fca4aa487595d699890ad02",
  "name": "Sasmita Rao 🎄",
  "email": "sasmita@example.com",
  "avatar": "photo",
  "avatar_url": "/media/avatars/0123456789abcdef0123456789abcdef",
  "avatar_fallback": "reindeer"
}
```

For an account without a photo, `avatar_url` is `null` and `avatar` equals `avatar_fallback`. The default is `tree`. The ten preset IDs are `tree`, `reindeer`, `snowman`, `santa`, `mrs-claus`, `teddy`, `penguin`, `fox`, `gift`, and `snowflake`. Only uploading a photo sets `avatar` to `photo`.

Send `{"name":"Sasmita Rao 🎄","avatar":"reindeer"}` to update both fields in one PATCH. Omit a field to keep it. Names are trimmed and accept 2–80 Unicode code points, including internal spaces and emojis. Empty updates, null values, unknown fields, invalid preset IDs, and out-of-range names return **422**. Changing only the name keeps the current photo. Selecting a preset removes the photo and saves that preset as the fallback.

Photo upload uses `multipart/form-data`. Send the raw JPEG, PNG or WebP file in the `file` field. Optional `name` uses the same validation as PATCH. Optional `avatar_fallback` takes one of the ten preset IDs. If omitted, the saved fallback is retained.

The file limit is 2 MiB. Oversize uploads return **413**, unsupported media types **415**, and invalid bytes, a format mismatch, animated images or oversized dimensions **422**. The server checks dimensions before decoding, applies EXIF orientation, and saves a fresh PNG of at most 512 pixels per side with metadata removed. Image files are outside SQLite. The media URL is relative to the API origin and must be fetched with the owner's bearer token. Use a temporary object URL for the image element. Old URLs and photos belonging to a different account return **404**. Deleting an already absent photo still returns **200** with the preset profile.

Login creates a 30-minute server-side session. Logout revokes only the session associated with the supplied token. Other sessions for the same account remain active. Tokens issued before session support require a new login. Keep the existing signup request and response shape, including the 12–128 character password requirement.

## Groups

### Create a group

`POST /groups`

```json
{
  "name": "December gifts",
  "budget": "750.25",
  "exchange_date": "2026-12-20",
  "description": "Bring your gift to the December meetup",
  "currency": "INR",
  "time_zone": "Asia/Kolkata",
  "wishlist_deadline": "2026-12-17",
  "restrictions_deadline": "2026-12-17",
  "draw_deadline": "2026-12-18"
}
```

The name is trimmed and must have 1–100 characters. The budget accepts a decimal string or JSON number from `0.01` through `999999.99`, with at most two decimal places. The exchange date must be a valid calendar date in `YYYY-MM-DD` format.

The optional description is trimmed and limited to 240 characters. Supported currencies are `INR`, `USD`, `GBP`, `EUR`, and `AUD`. New groups default to `INR` and `UTC`. Time zones use IANA names such as `Asia/Kolkata`. All deadlines are optional calendar dates on or before the event date. When a draw deadline is set, wishlist and restriction deadlines must also be on or before it. Each deadline includes the entire date in the exchange’s time zone. Afterward, wishlist writes, organiser restriction writes, and the initial draw return **409**, respectively. Reading remains available to authorized members and recovery can proceed after the draw deadline.

**201** returns the group summary. The creator is already a participant and the organiser.

```json
{
  "id": 1,
  "name": "December gifts",
  "budget": "750.25",
  "exchange_date": "2026-12-20",
  "is_organiser": true,
  "participant_id": 10,
  "invitation_code": "ABCDEF0123456789",
  "draw_completed": false,
  "status": "open",
  "description": "Bring your gift to the December meetup",
  "currency": "INR",
  "time_zone": "Asia/Kolkata",
  "wishlist_deadline": "2026-12-17",
  "restrictions_deadline": "2026-12-17",
  "draw_deadline": "2026-12-18",
  "organiser_id": "2c057ae45fca4aa487595d699890ad02",
  "participant_count": 1
}
```

Group and participant IDs are positive integers. `participant_id` is the current user's membership ID in this group. It is the same kind of ID as the roster IDs. User IDs from `GET /me` are UUID strings. The budget is returned as a two-decimal string. Groups migrated from Phase 3 can have `null` budget or exchange date if those values were never recorded.

`organiser_id` is an account ID string. `participant_count` counts active participants. Migrated groups keep `null` currency and deadlines until set.

Use `status` to decide what to display. `open` is ready for a first draw, `drawn` has current approved assignments, `pending_approval` has a candidate but no available assignments, `needs_repair` hides assignments until another recovery attempt, and `disbanded` is archived. The compatibility field `draw_completed` is true only while a current approved draw is active.

### Join a group

`POST /groups/join`

```json
{"invitation_code":"ABCDEF0123456789"}
```

Use the organiser’s current active code. A code contains 16 hexadecimal characters. Input is trimmed and case-insensitive. **201** returns a group summary with the caller's own `participant_id`, `is_organiser: false`, and `invitation_code: null`. With a usable invitation, a `drawn` group, missing replacement approval, or duplicate membership returns **409**. A `needs_repair` group accepts only the currently approved account. Well-formed unknown, expired, revoked, replaced or archived-group codes return **404**. Malformed codes return **422**.

### List and read groups

| Request | Success |
| --- | --- |
| `GET /groups` | **200** with an array of active memberships, sorted by group ID. An account with no active memberships gets `[]`. Each entry is a group summary. |
| `GET /groups/{group_id}` | **200** with the group summary plus an active `participants` array, sorted by participant ID. |

`participants` has exactly these fields per row.

```json
[
  {"id":10,"user_id":"2c057ae45fca4aa487595d699890ad02","name":"Asha Rao","avatar":"tree","avatar_url":null,"avatar_fallback":"tree"},
  {"id":11,"user_id":"52a085ba4de24cafb46a36058d1b250a","name":"Dev Shah","avatar":"photo","avatar_url":"/groups/1/participants/11/avatar/0123456789abcdef0123456789abcdef","avatar_fallback":"fox"}
]
```

In both responses, `invitation_code` is visible only to the organiser while the code is active. Group and roster responses contain no emails, passwords, password hashes, wishlists, or assignments. Fetch the roster's relative `avatar_url` from the API origin with a bearer token and render the PNG through an object URL. The group and both memberships must remain active. Inaccessible, removed, or replaced photos return **404**. After departure or disbanding, discard roster object URLs and group data.

### Edit, transfer, or disband

| Request | Example body | Success |
| --- | --- | --- |
| `PATCH /groups/{group_id}` | `{"name":"December meetup","description":null,"budget":"850.00","currency":"AUD","exchange_date":"2026-12-22","time_zone":"Australia/Sydney","wishlist_deadline":null,"restrictions_deadline":"2026-12-18","draw_deadline":"2026-12-19"}` | **200** with the saved group summary |
| `POST /groups/{group_id}/ownership` | `{"organiser_participant_id":11}` | **200** with the group summary from the former organiser’s perspective |
| `POST /groups/{group_id}/disband` | No body | **200** with the archived summary |
| `GET /groups/archived` | No body | **200** with an array of archived summaries, newest first, or `[]` |
| `GET /groups/{group_id}/history` | No body | **200** with an archived summary and `activity` |

Edit, transfer and disband are organiser-only. PATCH leaves omitted fields as saved. Use `null` to clear the description or deadlines. The other fields require values when sent. Date and deadline ordering are validated against the complete saved settings. A conflicting group name returns **409**. Transfer takes an active **participant ID** from this group. Self-transfer returns **422**, an ineligible target ID **404**, and a same-name group under the new owner **409**. The permissions change immediately. The former organiser remains a participant and can leave via dropout. Assignments and restrictions are preserved during transfer. Any outstanding replacement approval is cleared on organiser change.

Example archive summary, also returned on disband and as each archived list entry:

```json
{"id":1,"name":"December meetup","description":null,"budget":"850.00","currency":"AUD","exchange_date":"2026-12-22","organiser_id":"52a085ba4de24cafb46a36058d1b250a","archived_at":"2026-12-19T08:30:00Z","archived_by":"52a085ba4de24cafb46a36058d1b250a","status":"disbanded"}
```

History adds an `activity` array in saved order. For example:

```json
{"activity":[{"id":7,"type":"ownership_transferred","actor_id":"2c057ae45fca4aa487595d699890ad02","actor_name":"Asha Rao","participant_id":11,"participant_name":"Dev Shah","created_at":"2026-12-18T08:30:00Z"}]}
```

Event IDs and target participant IDs are integers. Actor IDs are account strings. Target ID and name are nullable. Event types are `exchange_created`, `member_joined`, `member_departed`, `ownership_transferred`, `invitation_regenerated`, `invitation_revoked`, `exchange_disbanded`, `wishlist_completed`, and `restrictions_submitted`. Completion events contain the acting member's identity and timestamp only. Archive responses omit rosters, invitation secrets, wishlist content, restriction selections and assignments. Archived lists and history include current and former members only. Most live routes return **409** to active members on archived groups and **404** to other callers. Dropout also returns **409** to former members of an archived group. Disbanded exchanges accept no further member or draw changes.

### Manage invitations

| Request | Example body | Success |
| --- | --- | --- |
| `GET /groups/{group_id}/invitation` | No body | **200** with the current invitation |
| `PUT /groups/{group_id}/invitation` | `{"expires_at":"2026-12-27T09:00:00Z"}` or `{}` | **200** with a new code. The prior code stops working immediately. |
| `DELETE /groups/{group_id}/invitation` | No body | **200** with the revoked invitation. Safe to repeat. |

```json
{"invitation_code":"ABCDEF0123456789","expires_at":"2026-12-27T09:00:00Z","status":"active"}
```

These routes are organiser-only. Status is `active`, `expired`, or `revoked`. `invitation_code` is `null` when expired or revoked. Create and regenerate default to seven days. Legacy codes have `expires_at: null` until regenerated. A custom expiry is a future datetime with an explicit UTC offset. Share the existing React link `/exchange/join?code=ABCDEF0123456789`. The join screen needs a 16-character hexadecimal input limit and still sends `POST /groups/join` after sign-in. An active invitation does not bypass draw state or replacement approval.

## Personal wishlist

### Structured items

All paths require a bearer token. The table uses paths relative to `/groups/{group_id}`.

| Request | JSON body | Success |
| --- | --- | --- |
| `GET /wishlist/items` | None | **200** with the caller's full structured wishlist |
| `GET /participants/{participant_id}/wishlist` | None | **200** with the specified active participant's full structured wishlist |
| `POST /wishlist/items` | Item fields below, without `id` | **201** with the created item, including `id` |
| `PATCH /wishlist/items/{item_id}` | One or more editable item fields, such as `{"notes":"Any shade","product_url":null}` | **200** with the updated item |
| `DELETE /wishlist/items/{item_id}` | None | **204** with an empty body |
| `POST /wishlist/complete` | None | **200** with the caller's completed wishlist |

Example item creation body:

```json
{"name":"Blue mug","description":"Glazed stoneware","product_url":"https://example.com/mugs/blue","estimated_price":"450.00","priority":"would_love","notes":"Any shade of blue"}
```

Example full wishlist response. Item mutations return one object from `items` in this format:

```json
{
  "participant_id": 10,
  "legacy_details": "A mug or a book",
  "items": [
    {"id":81,"name":"Blue mug","description":"Glazed stoneware","product_url":"https://example.com/mugs/blue","estimated_price":"450.00","priority":"would_love","notes":"Any shade of blue"}
  ],
  "completed_at": "2026-12-17T10:30:00Z"
}
```

Item IDs are positive integers distinct from participant IDs. The three priority pairs are `must_have` (**Must Have**), `would_love` (**Would Love**), and `just_an_idea` (**Just an Idea**). Create requires a trimmed name of 1–100 characters and a priority. Description and notes each allow up to 1,000 characters and default to `""`. Use `""` to clear either in PATCH. Product URLs are optional absolute HTTP(S) URLs up to 2,083 characters without embedded credentials. The backend validates them as text and makes no outbound request. Estimated price accepts a number or decimal string from `0` to `999999.99` with up to two decimals, in the exchange currency. Responses use a two-decimal string. Use `null` to clear `product_url` or `estimated_price`. Omitted PATCH fields keep their value.

Active members may read each other's wishlists. Every write targets the caller's membership, including for the organiser. Item IDs outside that membership return **404**. The wishlist deadline blocks writes and completion with **409**. The completion action works for empty wishlists and is idempotent until the next successful edit. Item changes and legacy-text edits clear `completed_at`. An unfinished wishlist has `completed_at: null`. Missing legacy text is `legacy_details: null` and no items is `items: []`.

### Legacy wishlist text

`PUT /groups/{group_id}/wishlist` creates or replaces the signed-in member's legacy text.

```json
{"details":"A paperback mystery or a blue mug"}
```

`details` is trimmed and must have 1–2000 characters. **200** returns the stored `{"details":"A paperback mystery or a blue mug"}`.

`GET /groups/{group_id}/wishlist` still returns **200** with the caller's own text in the same format. A member who has not saved one gets `{"details":null}`. Legacy text appears as `legacy_details` in the structured reads. Migration creates no items from that text.

## Forbidden pairs

`PUT /groups/{group_id}/restrictions` replaces the organiser's complete list. Use participant IDs from the group roster.

```json
{"pairs":[[11,10]]}
```

**200** returns the saved pairs in ascending ID order within each pair and sorted across the list.

```json
{"pairs":[[10,11]]}
```

Each pair blocks gifts in both directions. Self-pairs, reversed duplicates, and IDs outside the group return **422**. Sending `{"pairs":[]}` clears the list before the draw. After the draw, PUT returns **409**.

`GET /groups/{group_id}/restrictions` returns **200** with the same `pairs` format, including after the draw. The response includes only pairs between active participants. A group member who is not the organiser receives **403** for either restriction request.

### Private directional restrictions

| Request relative to `/groups/{group_id}` | JSON body | Success |
| --- | --- | --- |
| `GET /restrictions/me` | None | **200** with the caller's own list and submission timestamp |
| `PUT /restrictions/me` | `{"excluded_participant_ids":[11]}` | **200** with the saved list and submission timestamp |
| `POST /restrictions/me/submit` | None | **200** with the caller's submitted list |
| `GET /restrictions/completion` | None | **200** with active participant IDs and status, organiser only |

```json
{"excluded_participant_ids":[11],"submitted_at":"2026-12-17T10:30:00Z"}
```

```json
{"participants":[{"participant_id":10,"status":"submitted"},{"participant_id":11,"status":"not_submitted"}]}
```

If participant 10 selects participant 11, this blocks 10 giving to 11. The reverse remains eligible unless a separate rule blocks it. Use active same-exchange participant IDs. Self, duplicate, departed, and cross-exchange IDs return **422**. PUT replaces the active selections. Changing them clears `submitted_at`; saving the same selections preserves it. GET omits targets who have departed. Existing stored rows referring to departed members remain in the database and are excluded from matching.

Submitting `[]` counts as complete, including when the member never made a PUT request. Repeated submission preserves the timestamp and records no additional event. Draws use saved selections including unsubmitted ones, so a private selection is respected even if the member forgets to submit. Submission tracks readiness without gating the initial draw. Only the caller can retrieve their selections. The organiser's completion response and activity records omit the selections and their count.

Wishlist writes and completion are blocked after the wishlist deadline. Personal restriction writes and submission are blocked after the restriction deadline and while a draw is active or pending approval. During `needs_repair`, existing members can update their own restrictions within the deadline. An approved replacement who joins during `needs_repair` can edit and complete their own wishlist, and edit and submit their own restrictions even after the deadlines. The exception ends on recovery, withdrawal, or disbanding. Other members' deadlines stay in force. The replacement starts with empty preferences. The exception marker is written at join and applies to replacement joins from schema version 8 onward.

## Draw versions, assignment, and dropout

Exchange `status` is `open`, `drawn`, `pending_approval`, `needs_repair`, or `disbanded`. A draw version is internally `active`, `pending_approval`, `superseded`, or `rejected`. Version IDs and metadata are not assignment mappings; no API returns historical assignments or the candidate mapping to the organiser.

### Initial draw

`POST /groups/{group_id}/draw` accepts an empty body or `{}`. Only the organiser can draw. The randomized backtracking matcher prevents self-assignment and duplicate recipients, and combines organiser bidirectional pairs with each active participant's own directional restrictions. A successful first draw is active immediately and returns **200**:

```json
{"group_id":1,"status":"drawn"}
```

Duplicate draws, fewer than two active participants, impossible restrictions, or a missed initial draw deadline return **409**. A failed initial draw leaves the group `open`. Draw responses never contain assignments or private restrictions.

### My assignment

`GET /groups/{group_id}/assignment` returns **200** to an active participant only when an approved version is active:

```json
{
  "recipient": {"id":3,"name":"Maya Patel","wishlist":"A paperback mystery"},
  "budget":"750.25",
  "exchange_date":"2026-12-20"
}
```

This is the caller's recipient only; it contains no incoming giver. The legacy `recipient.wishlist` is `null` when no legacy text exists. Structured wishlist items remain on the member wishlist endpoint. While `pending_approval` or `needs_repair`, this route returns **409**; former participants and outsiders receive **404**. Responses use `Cache-Control: no-store`.

### Leave, remove, and automatic repair

`POST /groups/{group_id}/dropout` accepts `{}` or no body to withdraw the caller. The organiser can remove a member by sending `{"participant_id":4}`. A successful withdrawal returns **200**, for example:

```json
{"participant_id":4,"status":"pending_approval","draw_version_id":7,"outcome":"withdrawn","repair_method":"direct"}
```

- Before the first draw, withdrawal leaves the group `open`; `draw_version_id` and `repair_method` are `null`.
- After an approved draw, withdrawal immediately invalidates the active version. Its assignments remain internal as history, while all assignment and gift-progress reads are blocked.
- The backend attempts direct repair, then randomized backtracking while preferring existing valid matches. A successful repair creates a new `pending_approval` version; `repair_method` is `direct` or `backtracking`. It does not activate automatically.
- If no valid candidate can be built, the group becomes `needs_repair`; `draw_version_id` and `repair_method` are `null`. The organiser can retry after changing the roster or recovery rules.
- A withdrawal while a candidate is pending supersedes that candidate and retries repair against the new roster. Thus pending candidates cannot remain valid after roster changes.
- Repeated withdrawal returns `outcome: "already_withdrawn"` and `repair_method: null`. If the organiser withdraws, ownership transfers to the lowest-ID eligible active participant unless there is no conflict-free successor; in that case the operation fails with **409**.

Regular members receive **403** when removing someone else. An organiser's unknown target returns **404**. Departed members lose group, wishlist, restriction and assignment access and cannot rejoin using the same membership.

### Review and decide a candidate

The organiser may inspect safe metadata only; the candidate's assignment mapping is never returned:

| Request | Success and permission |
| --- | --- |
| `GET /groups/{group_id}/draws/pending` | **200** metadata; organiser only |
| `POST /groups/{group_id}/draws/{draw_version_id}/approve` | **200** with `{"group_id":1,"status":"drawn"}`; organiser only |
| `POST /groups/{group_id}/draws/{draw_version_id}/reject` | **200** with `{"group_id":1,"status":"needs_repair"}`; organiser only |

Pending metadata:

```json
{"draw_version_id":7,"status":"pending_approval","participant_count":3,"created_at":"2026-12-18T08:30:00Z"}
```

No pending candidate returns **404**. Approving or rejecting a non-current, stale, or already-decided candidate returns **409**. Approval takes a write lock, verifies current organiser ownership, roster revision and participant count, and revalidates the full mapping against current membership and both restriction types. A stale candidate is superseded and the exchange returns to `needs_repair`. A valid approval atomically activates that version, sets `drawn`, and makes assignments available. Rejection marks the version rejected, keeps assignments unavailable, and returns to `needs_repair` for another attempt. Non-organisers receive **403**.

### Replacement and recovery

When `status` is `needs_repair`, the organiser may approve a registered account to join using `PUT /groups/{group_id}/replacement`:

```json
{"email":"maya.replacement@example.com"}
```

**200** returns `{"approved":true}`. Send `{"email":null}` to revoke and receive `{"approved":false}`. Approval is single-use, replaced by a later approval, and cleared on join, successful recovery, ownership change or disband.

The approved person joins with the active invitation code through `POST /groups/join`; the **201** summary has `status: "needs_repair"`. They start with their own profile and empty wishlist/restrictions; they never inherit the departed member's preferences. The scoped preference exception allows them to submit preferences after deadlines until successful recovery, withdrawal or disband. Existing members remain subject to normal deadlines.

Retry recovery with `POST /groups/{group_id}/draw` and `{}` to preserve the saved organiser pairs. To change the complete organiser pair list as part of a successful recovery, send `{"recovery_pairs":[]}` or a replacement `pairs` list. A failed **409** recovery rolls back the proposed organiser-pair change. Personal directional restrictions are never replaced or removed by this option. Successful recovery creates a `pending_approval` version; assignments stay unavailable until the organiser approves it.

### Private gift progress

| Request | JSON body | Success |
| --- | --- | --- |
| `GET /groups/{group_id}/assignment/progress` | None | **200** with only the caller's own progress |
| `PUT /groups/{group_id}/assignment/progress` | `{"draw_version_id":7,"status":"purchased"}` | **200** with the saved progress |

```json
{"draw_version_id":7,"status":"planning"}
```

The only accepted status values are `planning`, `purchased`, `wrapped`, and `ready_to_give` (labels: Planning, Purchased, Wrapped, Ready to Give). Only an active assigned giver can access their own row; recipient, other members and organiser receive no access to another person's progress. Writes must name the current approved `draw_version_id`. A stale version, pending or invalidated draw, or missing assignment returns **409**. When recovery preserves the exact giver-recipient pair, its progress is preserved. A changed pair starts at `planning`.

### Activity privacy

Draw lifecycle adds `draw_completed`, `draw_invalidated`, `draw_repair_attempted`, `draw_pending_approval`, `draw_approved`, `draw_rejected`, and `replacement_recovered` events. Existing archive history exposes event type, actor and optional affected member only. It never includes assignments, personal restriction selections, wishlist content, or gift progress.

## Activity and notifications

### Active exchange activity

`GET /groups/{group_id}/activity` returns **200** with the same event shape as the archive `activity` array, ordered oldest first:

```json
[
  {
    "id": 7,
    "type": "member_joined",
    "actor_id": "2c057ae45fca4aa487595d699890ad02",
    "actor_name": "Asha Rao",
    "participant_id": 11,
    "participant_name": "Dev Shah",
    "created_at": "2026-12-18T08:30:00Z"
  }
]
```

Only active members of a non-disbanded exchange can read its feed. Outsiders and departed members receive **404**; active members requesting the feed after disbanding receive **409** and can instead use the authorized archive history route. Events include membership, ownership, disband, wishlist completion, draw, repair, approval/rejection and replacement-recovery lifecycle types. The feed never includes assignment mappings, forbidden selections, wishlist content or gift progress.

### Private notifications

Notifications belong to the authenticated account and remain readable after leaving or disbanding an exchange. List results are newest first, with an exclusive `before_id` cursor. `limit` defaults to 50 and must be from 1 to 100.

| Request | JSON body | Success |
| --- | --- | --- |
| `GET /notifications?limit=50&before_id=123` | None | **200** notification page |
| `GET /notifications/unread-count` | None | **200** with the unread count |
| `PATCH /notifications/{notification_id}` | `{"read":true}` | **200** with the updated notification |
| `PATCH /notifications/read-all` | None | **200** with the number changed to read |

```json
{
  "notifications": [
    {
      "id": 25,
      "type": "approval_required",
      "group_id": 42,
      "created_at": "2026-12-18T08:30:00Z",
      "read_at": null
    }
  ],
  "next_before_id": null
}
```

`GET /notifications/unread-count` returns `{"unread_count":1}`. Marking one notification read is idempotent and preserves its first `read_at`; it returns **404** if the notification belongs to another account or does not exist. Mark-all is also idempotent and returns `{"updated_count":1}`; a repeated call returns zero.

Notification types are:

- `approval_required`: sent to the current organiser when a repaired candidate awaits approval.
- `repair_required`: sent to the current organiser when repair is impossible, an approval candidate is stale, or the organiser rejects a candidate.
- `draw_active`: sent to each active member when the initial draw activates or an approved recovery becomes active.

Notification bodies expose only `id`, `type`, `group_id`, `created_at`, and `read_at`. They contain no actor identity, assignments, restriction selections, wishlists or gift progress. Each notification is inserted in the same transaction as its activity event and domain change. Per-user event and deduplication constraints prevent duplicate notices on retries.

## Errors

| Status | Meaning |
| --- | --- |
| **401** | Missing, invalid, or expired token. Login also uses this status for incorrect credentials. |
| **403** | An active member tried an organiser-only action without ownership. |
| **404** | Missing or inaccessible group, participant, history or photo, or an unusable invitation code. |
| **409** | Duplicate signup email, group name, membership or draw, unavailable assignments, an impossible draw, a missed deadline, or an operation blocked by archive or draw state. |
| **413** | Photo file or multipart request exceeds the upload size limit. |
| **415** | Unsupported profile photo media type. |
| **422** | Invalid input. Unexpected fields on group request bodies are rejected. |

Most errors return `{"detail":"Group not found."}` with a message specific to the failure. Field validation errors return an array under `detail`, such as `{"detail":[{"loc":["body","name"],"msg":"String should have at least 1 character","type":"string_too_short"}]}`. A forbidden-pair rule violation returns a message string under `detail`.
