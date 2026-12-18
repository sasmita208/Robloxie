# Robloxie / Secret Santa, Sorted frontend alignment

This review compares Aditi’s published frontend with the FastAPI API. **Frontend** is observed behaviour at the pinned commit. The current backend includes Milestone 8 scheduled reminders and private notification preferences alongside general redraws, private participant redraw requests, restriction requests, activity, versioned draws and giver-only gift progress. Keep FastAPI JSON in `snake_case` and translate it at the frontend service boundary.

## Source inspection and exact mapping status

Fetched the GitHub `frontend` branch into a separate temporary checkout at commit [`eff69b1de4e2a974c73f9670a9997c43cc99a4a8`](https://github.com/sasmita208/Robloxie/commit/eff69b1de4e2a974c73f9670a9997c43cc99a4a8).

| Inspected file | Verified role |
| --- | --- |
| `frontend/src/services/auth.js` | Browser account and profile service. PBKDF2 verifier, salt and profile live in `robloxie.accounts`. The local session holds `{id}`. |
| `frontend/src/services/exchanges.js` | Synchronous browser service for membership, transfers, disbanding, and drawing. It writes the complete mock model to `robloxie.exchanges`. |
| `frontend/src/services/storage.js` | `readStorage(key, fallback)` reads parsed JSON or returns the fallback. `writeStorage(key, value)` serializes JSON. Both use the `robloxie.` prefix. |
| `frontend/src/context/AuthContext.jsx` | `AuthProvider({children})` supplies `user`, `signup(details)`, `login(details)`, `updateProfile(details)` and `logout()`. Only signup and login currently await work. It reloads the local session on storage events. |
| `frontend/src/data/avatars.js` | `avatarOptions` exports ten objects with `id`, `label` and `color`. All ten agreed IDs match. |
| `frontend/src/utils/invitationLinks.js` | `createInvitationLink(inviteCode, origin)` builds `/exchange/join?code=...`. `inviteCodeFromSearch(search)` reads `code` or returns `""`. `protectedReturnTo(location)` preserves path, query and hash. The join page reads the query itself. |
| `frontend/src/components/Avatar.jsx` | `AvatarArt({type = "tree", photo, className = ""})` uses `photo` as an image source for `type: "photo"`. The component can already render an object URL. |

Also checked `App.jsx`, `main.jsx`, `Auth.jsx`, `Profile.jsx`, `Dashboard.jsx`, `ExchangeForms.jsx`, `ExchangeOverview.jsx`, `Shell.jsx`, `InvitePanel.jsx`, `useAuth.js`, `authContextValue.js`, `format.js`, both service tests, and the frontend README and package manifest. The service objects and fixtures are the available data models. Wishlist and restriction panels are placeholders. There are no frontend services for restriction/redraw requests, general redraw, replacement approval, draw-version approval, gift progress or notifications in this commit.

Backend evidence is in [API_CONTRACT.md](API_CONTRACT.md), [README.md](README.md), [groups.py](groups.py), [preferences.py](preferences.py), [exchanges.py](exchanges.py), [matching.py](matching.py), [reminder_scheduler.py](reminder_scheduler.py), and [migrations](migrations/). Milestones 3 through 8 advance the schema from 7 to 15. The pinned frontend does not yet include restriction/redraw-request, draw-version, gift-progress, activity, notification or reminder-preference services.

## Service operations and endpoint coverage

`{group_id}` identifies an exchange, and `{participant_id}` identifies a member of that exchange. The operations below map to existing routes, including routes that need a behaviour or payload change.

| Verified service export or operation | Backend endpoint | Alignment |
| --- | --- | --- |
| `register({name,email,password})` | `POST /signup` → `POST /login` → `GET /me` | Mock returns a user and signs in. Signup currently returns the public profile with **201** and no token. Chain login and profile load to preserve the screen flow. On signup success followed by login failure, prompt for login without resubmitting signup. |
| `login({email,password})` | `POST /login` → `GET /me` | The mock returns a user. The API returns `{access_token,token_type,expires_in}`. Send only email and password even when the caller passes `name`. |
| `getSession()` | `GET /me` with the current bearer token | Current synchronous `user|null` becomes async bootstrap with loading, signed-in and signed-out states. |
| `getProfileById(userId)` | Use each authorized `GET /groups/{group_id}` roster response | Mock returns another local user profile or null. Use roster names and safe avatar fields in `ExchangeOverview`. A global profile lookup or email exposure is unnecessary. |
| `updateProfile(userId, {name,avatar,avatarData="",avatarFallback})` | `PATCH /me`, `PUT /me/avatar/photo`, `DELETE /me/avatar/photo` | Keep the context-facing profile result. The server derives ownership from the token. Send the preset or the original multipart file through the adapter. Keep `userId` and data URLs out of requests. |
| `logout()` | `POST /logout` | Revokes the current bearer session with **204**. Clear local session and private state. The mock removes only `robloxie.session`. |
| `listForUser(userId)` | `GET /groups` and `GET /groups/archived` | Use `participant_count` for active dashboard cards and the separate archive list for history. |
| `createExchange(values,user)` | `POST /groups` | Send `name`, `budget`, `exchange_date` and optional description, currency, time zone and deadline fields. The API derives organiser from auth. |
| `joinExchange(code,user)` | `POST /groups/join` with `{"invitation_code":"..."}` | Current backend supports approved replacement joining while `needs_repair`. The mock allows ordinary post-draw joining and re-joining after departure. Use backend gates for both cases. |
| `getExchange(id)`, `getExchangeForMember(id,userId)` | `GET /groups/{group_id}` and `GET /groups/{group_id}/history` | Use one authorized detail request. Current API **404** covers both unknown and inaccessible exchanges. The mock can read an unrestricted snapshot to show a distinct non-member screen. |
| `transferOwnership(exchangeId,currentOwner,newOwnerId)` | `POST /groups/{group_id}/ownership` | The mock target is an account ID. Resolve it to the active numeric participant ID from the roster for the request. The former owner remains a member immediately after transfer and can then leave. |
| `disbandExchange(exchangeId,user)` | `POST /groups/{group_id}/disband` | Close memberships and assignment reads, invalidate invitations and expose authorized history metadata. |
| `leaveExchange(exchangeId,user)` | `POST /groups/{group_id}/dropout` with `{}` | Mock blocks owner self-leave until explicit transfer. Current backend can auto-transfer to an eligible successor. Keep the explicit transfer-first UI and preserve the existing API behaviour until any change is agreed. |
| `runDraw(exchangeId,user)` | `POST /groups/{group_id}/draw` with `{}` | Mock returns a whole exchange, including the full mapping. Backend returns only `{group_id,status}`. Initial draws become active immediately after explicit organiser restriction finalisation; a successful dropout rematch returns `pending_approval`. General redraw uses its separate confirmed endpoint and immediately activates a different valid matching. Refetch group details, and use only the caller-only assignment endpoint when status is `drawn`. |
| Active draw metadata | `GET /groups` and `GET /groups/{group_id}` include `active_draw_version_id` | Nullable approved version ID; present only when `status` is `drawn`, otherwise `null`. Archived summaries also return `null`. This is safe metadata, not an assignment or history lookup. |
| General redraw | Organiser-only `POST /groups/{group_id}/redraw` with `{"confirmed":true,"reason":"...","expected_draw_version_id":7}` | Confirm with an explicit user action, send the current approved version ID and a non-empty reason (max 500 characters). Success returns `{group_id,status}` and activates a new version. **409** means stale state or no alternative; if none exists, the current draw remains active. |
| Participant redraw request | `POST /groups/{group_id}/redraw-requests`, `GET /groups/{group_id}/redraw-requests/mine`, owner-only `DELETE /groups/{group_id}/redraw-requests/{request_id}` | Requests contain no target or reason. One pending request per participant is allowed. Approval/rejection only resolves a request and never starts a redraw. |
| Organiser redraw-request review | Organiser-only `GET /groups/{group_id}/redraw-requests` and `PATCH /groups/{group_id}/redraw-requests/{request_id}` with `{"decision":"approve"}` or `{"decision":"reject"}` | The organiser sees requester identity and status. Notify the requester privately of the decision; the organiser separately chooses whether to call general redraw. |
| Wishlist panel placeholder | `GET/POST /groups/{group_id}/wishlist/items`, `PATCH/DELETE /groups/{group_id}/wishlist/items/{item_id}`, `POST /groups/{group_id}/wishlist/complete` | Add owner-scoped adapter methods and merge the saved item into the UI by numeric item ID. |
| Member wishlist view | `GET /groups/{group_id}/participants/{participant_id}/wishlist` | Active members may read active members' wishlists. Render `legacy_details` as its own text. |
| Restrictions panel placeholder | `GET/PUT /groups/{group_id}/restrictions/me`, `POST /groups/{group_id}/restrictions/me/submit`, organiser-only `GET /groups/{group_id}/restrictions/completion`, and `POST /groups/{group_id}/restrictions/finalise` | Treat legacy `PUT /restrictions/me` as read-only compatibility: identical legacy selections return **200**, changed selections return **409**. Use restriction requests for new proposals. Keep organiser pairs separate. The organiser must explicitly finalise after roster, rule, or request changes; no pending requests does not imply finalised. |
| Restriction request workflow | `POST /groups/{group_id}/restriction-requests`, `GET /groups/{group_id}/restriction-requests/mine`, organiser-only `GET /groups/{group_id}/restriction-requests`, organiser-only `PATCH /groups/{group_id}/restriction-requests/{request_id}`, owner-only `DELETE` on that request path | Keep reasons and pending selections private. The organiser chooses `directional` or `bidirectional` when approving; resolve all pending requests before drawing. Requesters receive decision notifications privately. |
| Recipient view | `GET /groups/{group_id}/assignment` | Fetch only the caller's recipient. Use the returned recipient participant ID to load their structured wishlist. |
| No frontend export for organiser removal, replacement approval or pending approval | `POST /groups/{group_id}/dropout` with `{participant_id}`, `PUT /groups/{group_id}/replacement`, and draw approval routes | Preserve email-targeted replacement approval and `{"email":null}` to revoke. Pending draw approval is a separate action from issuing a replacement invitation. |

These backend routes are implemented but have no matching frontend service in the inspected commit:

| Frontend operation | Backend endpoint and caller |
| --- | --- |
| Review pending draw metadata or approve/reject | `GET /groups/{group_id}/draws/pending`, `POST /groups/{group_id}/draws/{draw_version_id}/approve`, `POST /groups/{group_id}/draws/{draw_version_id}/reject`; organiser only |
| Read or update my gift progress | `GET /groups/{group_id}/assignment/progress`, `PUT /groups/{group_id}/assignment/progress`; current approved giver only |
| Organiser gift progress totals | Organiser-only `GET /groups/{group_id}/gift-progress/summary` | Returns `draw_version_id`, `total_assignments`, and counts for `planning`, `purchased`, `wrapped`, and `ready_to_give`. **403** for other members; **409** without an active approved draw. Never returns individual identities or records. |
| View activity and manage notifications | `GET /groups/{group_id}/activity`; `GET /notifications`, `GET /notifications/unread-count`, `PATCH /notifications/{notification_id}`, `PATCH /notifications/read-all`. Activity requires active group membership; notifications are scoped to the signed-in account. |

Add an adapter method for `PATCH /groups/{group_id}` and invitation methods for GET, PUT and DELETE on `/groups/{group_id}/invitation`. Current and former members can read archived history. Redeem the same 16-character code through the existing join flow.

## IDs, fields, and types

### Identity and avatar fields

- **Account ID** is the opaque string in `GET /me.id`. Current accounts use a 32-hexadecimal-character UUID string without hyphens. Use account IDs for account identity and the current `organiser_id`. Compare them as strings.
- **Participant ID** is a positive integer identifying one membership row. Current group summaries expose the caller’s `participant_id`. Each current roster object has `id` and `name`, where that `id` is a participant ID. Dropout, wishlist member reads, and both restriction types take participant IDs. The roster also returns `user_id` as a string for identity comparisons while retaining the existing numeric `id`.
- **Group ID** is a separate positive integer. Use it in exchange route paths. A user can have different participant IDs in different groups.

| Frontend user field | Backend field or adapter rule | Type |
| --- | --- | --- |
| `id`, `name`, `email` | Existing `id`, `name`, `email`. Email is part of the caller’s own profile only. Editing the display name keeps the account ID. | Strings |
| `avatar` | Current `avatar`, with the verified keys below. Defaults to `tree` for accounts without avatar data. | String enum, including `photo` |
| `avatarData` | The mock stores a data URL string or `""`. Map current `avatar_url` (string or null) to an authorized object URL string for `AvatarArt.photo`. Keep the original `File` for multipart upload. The backend stores the photo outside SQLite. | Frontend string |
| `avatarFallback` | Map current `avatar_fallback`. The backend saves the preset and restores it on deletion. The default is `tree`. | Avatar ID string excluding `photo` |

### Exchange fields

| Frontend field | Backend field or source | Type and notes |
| --- | --- | --- |
| `id`, `name` | Existing `id`, `name` | Mock exchange ID is a string, generally a UUID. Backend group ID is a positive integer. Stringify only for routing and validate numeric IDs before API calls. Name is a string in both. |
| `description` | `description` | Mock string, up to 240 characters in the form. Use null for unknown legacy descriptions and `""` for the edit control. |
| `budget` | Existing `budget`, stored as `budget_cents` | Form supplies a string and mock stores a number. API returns a two-decimal string or legacy null. Keep the server decimal string for writes and format both decimals for display. |
| `currency` | `currency` | Form offers `INR`, `USD`, `GBP`, `EUR`, `AUD` and defaults to `INR` for new groups. Preserve unknown legacy currency as null. |
| `date` | Existing `exchange_date` | Calendar date `YYYY-MM-DD` or legacy null. The mock form requires today or later. The API currently accepts any valid calendar date. Handle missing dates before formatting. |
| `wishlistDeadline` | `wishlist_deadline` | Send `YYYY-MM-DD` or null. Map `giftPreparationDeadline`, `restrictionsDeadline`, `drawDeadline`, and `timeZone` controls to `gift_preparation_deadline`, `restrictions_deadline`, `draw_deadline`, and `time_zone`. Dates are inclusive in the exchange's time zone, which defaults to UTC. The optional gift-preparation date must be on or before the event date and, when set, the draw date. |
| `inviteCode` | Existing organiser-only `invitation_code` | Mock generates six characters and shows the field to all viewers. API uses 16 hexadecimal characters and null for other members. Hide the share control without a credential and keep the existing link query format. |
| `organizerId` | `organiser_id`. Existing `is_organiser` is a caller-specific boolean. | Account ID string. Keep both identity and permission semantics. |
| `participants` | `participants[]` with `id`, `user_id`, `name`, `avatar`, `avatar_fallback` and `avatar_url` | Map `user_id` to frontend `id`, numeric `id` to `participantId`, and protected group photos to temporary object URLs. Omit roster emails. |
| `drawStatus` | `status`: `open`, `drawn`, `pending_approval`, `needs_repair`, or `disbanded`. Keep `draw_completed` as a compatibility field. | Assignment readiness comes from `status: "drawn"`, not from a prior draw flag. |
| `restrictionsFinalised` | `restrictions_finalised` | Boolean state from the group summary. Refresh after roster, organiser-pair, restriction-request, or ownership changes. Show an organiser-only finalise action when false; successful draws, recovery retries, and repaired-draw approval require it. |
| `assignments` | Caller’s `GET /groups/{group_id}/assignment` response only | Mock stores null or `[{giverId,recipientId}]` using account IDs. Use a separate `myAssignment` view model and never copy or synthesize a mapping. |
| `restrictions` | Organiser-pair response or caller’s own private restrictions, depending on view | Mock stores `[{giverId,recipientId}]` using account IDs and treats each edge as directional. Keep separate resources using numeric participant IDs at the API boundary. The organiser completion view carries status only. |
| `departures`, `activity` | Active `GET /groups/{group_id}/activity` and archive history `activity[]`. | Map event `id` from integer to string if the UI expects a string, and `created_at` to `createdAt`. Use nullable `participant_id` and `participant_name` for the affected roster member. Draw events include nullable `draw_version_id` as metadata; non-draw events return null. Request-created/cancelled events redact `actor_id` and use generic `actor_name`; all other events retain their actor. |
| `notifications` | `/notifications` list/read routes return account-private items with `id`, `type`, `group_id`, `created_at`, and `read_at`. | Translate timestamps and notification type to UI copy. Types include restriction/redraw request decisions, draw events, and `wishlist_reminder`, `gift_deadline_reminder`, `event_day_reminder`; no notification contains request details, assignments, restriction selections or progress. Follow `next_before_id` when loading older notifications. |
| `notificationPreferences` | `GET/PATCH /notifications/preferences` | Account-private booleans `wishlist_reminders_enabled`, `gift_deadline_reminders_enabled`, and `event_day_reminders_enabled`. Defaults are `true`; PATCH sends a non-empty subset and returns the complete saved object. Translate to camelCase at the adapter. These toggles do not disable essential draw invalidation, approval or repair notices. |
| `status`, `closed`, `disbandedBy`, `disbandedAt` | Archive response `status: disbanded`, `archived_by`, `archived_at` | Mock archive sets `status: "disbanded"`, `closed: true`, owner account ID string and ISO timestamp. The UI also recognizes `closed` in join checks. Derive these view fields from an authorized archived response. |

### Status and enum values

| Domain | Values |
| --- | --- |
| Confirmed avatars | `tree`, `reindeer`, `snowman`, `santa`, `mrs-claus`, `teddy`, `penguin`, `fox`, `gift`, `snowflake`. A user with an uploaded photo uses `avatar: "photo"` and `avatar_url`. |
| Wishlist priority labels | **Must Have** → `must_have`, **Would Love** → `would_love`, **Just an Idea** → `just_an_idea`. |
| Gift progress | **Planning** → `planning`, **Purchased** → `purchased`, **Wrapped** → `wrapped`, **Ready to Give** → `ready_to_give`. |
| Draw visibility | Mock emits `not-drawn`, `drawn`, `redraw-required`, `invalidated`. Map API `open` → `not-drawn`, `drawn` → `drawn`, `pending_approval` → a distinct approval-pending view, `needs_repair` → repair-needed view (existing `redraw-required`), and `disbanded` → `invalidated`. Do not show a recipient unless the API status is `drawn`. |
| Draw-version lifecycle | Internal statuses are `active`, `pending_approval`, `superseded`, and `rejected`. Historical assignment mappings remain internal regardless of state. |
| Restriction completion | `not_submitted`, `submitted`. An explicit empty submission counts as completed. |
| Restriction requests | Statuses: `pending`, `approved`, `rejected`, `cancelled`. Approval behavior: `directional` or `bidirectional`; pending requests must be decided or cancelled before explicit finalisation. |
| Activity types | Active feed and archive history also include restriction/redraw request lifecycle events and `draw_redrawn`. Create/cancel events redact actor identity; no request reason, target, private selection or redraw reason is returned. |
| Draw activity metadata | `draw_version_id` references the source, candidate, or resulting version for draw lifecycle events; it is `null` for non-draw events. It never includes assignment mappings. |
| Notification types | `approval_required`, `repair_required`, `draw_active`, `draw_invalidated`, `restriction_request_received`, `restriction_request_approved`, `restriction_request_rejected`, `redraw_request_received`, `redraw_request_approved`, `redraw_request_rejected`. |
| Reminder preferences | `wishlist_reminders_enabled`, `gift_deadline_reminders_enabled`, `event_day_reminders_enabled`; all are booleans, default true. |
| Reminder notifications | `wishlist_reminder`, `gift_deadline_reminder`, `event_day_reminder`. |

## JSON examples

The following examples use group `42`, organiser account `"2c057ae45fca4aa487595d699890ad02"`, and participant IDs `10` and `11`. These values are illustrative. The exact current formats are in [API_CONTRACT.md](API_CONTRACT.md).

**Authentication requests.** Current `POST /signup` takes `{"name":"Sasmita 🎄","email":"sasmita@example.com","password":"ExampleOnly!2026"}` and returns `{id,name,email}` with **201**. Current `POST /login` accepts email and password and returns `{"access_token":"<JWT>","token_type":"bearer","expires_in":1800}` with **200**. Authenticated `GET /me` returns the expanded profile. `POST /logout` takes no body and returns **204**, then requests using that token return **401**. Tokens issued before schema version 6 require a new login.

**Profile update and photo response.** `PATCH /me` accepts editable fields such as `{"name":"Sasmita 🎄","avatar":"tree"}` and returns the saved profile. `PUT /me/avatar/photo` takes multipart `file`, optional `avatar_fallback`, and optional `name` so one Save action can apply the photo and display name together. The server accepts JPEG, PNG and WebP up to 2 MiB and saves a sanitized PNG. `DELETE /me/avatar/photo` restores the stored fallback and returns the profile. Replacing a photo changes its media URL and invalidates the old one.

```json
{
  "id": "2c057ae45fca4aa487595d699890ad02",
  "name": "Sasmita 🎄",
  "email": "sasmita@example.com",
  "avatar": "photo",
  "avatar_fallback": "reindeer",
  "avatar_url": "/media/avatars/0123456789abcdef0123456789abcdef"
}
```

**Exchange editing.** `PATCH /groups/42` accepts the same settings as creation, with omitted fields preserved. Returns the full saved group summary, including `organiser_id` and `participant_count`.

```json
{
  "name": "December gifts",
  "description": "Office exchange",
  "budget": "750.25",
  "currency": "INR",
  "exchange_date": "2026-12-20",
  "wishlist_deadline": "2026-12-18",
  "gift_preparation_deadline": "2026-12-19",
  "time_zone": "Asia/Kolkata",
  "restrictions_deadline": "2026-12-18",
  "draw_deadline": "2026-12-19"
}
```

**Wishlist items.** Owner request to `POST /groups/42/wishlist/items`, followed by a full wishlist GET response. New items omit the server-owned ID. PATCH accepts only edited fields. DELETE returns **204**. Item prices are decimal strings in the exchange currency, with null for an unknown estimate.

```json
{
  "name": "Blue mug",
  "description": "A dishwasher-safe ceramic mug",
  "product_url": "https://example.com/products/blue-mug",
  "estimated_price": "450.00",
  "notes": "Any shade of blue",
  "priority": "would_love"
}
```

```json
{
  "participant_id": 10,
  "legacy_details": "A mug or a book",
  "completed_at": null,
  "items": [{
    "id": 81,
    "name": "Blue mug",
    "description": "A dishwasher-safe ceramic mug",
    "product_url": "https://example.com/products/blue-mug",
    "estimated_price": "450.00",
    "notes": "Any shade of blue",
    "priority": "would_love"
  }]
}
```

**Directional restrictions.** Participant 10 sends `{"excluded_participant_ids":[11]}` to `PUT /groups/42/restrictions/me`. This blocks 10 giving to 11. It leaves 11 giving to 10 eligible unless another rule blocks it. The caller's response is `{"excluded_participant_ids":[11],"submitted_at":null}` after an edit. Call `POST /groups/42/restrictions/me/submit` to complete the list, including an empty one. The organiser's completion response is `{"participants":[{"participant_id":10,"status":"submitted"},{"participant_id":11,"status":"not_submitted"}]}`. Keep participant IDs in both restriction APIs. An approved replacement who joins during repair can prepare their own preferences after the deadlines, through successful recovery. Existing members remain subject to their deadlines.

**Restriction compatibility and finalisation.** Existing personal directional rows remain preserved and effective. The legacy `PUT /groups/42/restrictions/me` is now read-only: an identical list is an idempotent **200**; a changed list returns **409** without changing stored rules. Use the request workflow for new restrictions, and do not infer organiser approval from a participant's submission status. `POST /groups/42/restrictions/finalise` has no body and returns `{"finalised":true,"finalised_at":"2026-12-18T08:30:00Z"}`. Expose `restrictions_finalised` from group summaries. The organiser must finalise explicitly after changes; an empty request queue is not finalisation. A membership, effective-rule, or restriction-request change clears the state.

**Restriction requests.** A participant sends `{"target_participant_id":11,"reason":"Optional explanation"}` to `POST /groups/42/restriction-requests`; omit `reason` when not needed. The **201** response is `{"id":31,"target_participant_id":11,"target_name":"Dev Shah","reason":"Optional explanation","status":"pending","created_at":"2026-12-18T08:30:00Z"}`. Use `GET /groups/42/restriction-requests/mine` for the caller's pending requests. The organiser uses `GET /groups/42/restriction-requests` to review all request statuses and reasons. Approve with `PATCH /groups/42/restriction-requests/31` and `{"decision":"approve","behavior":"directional"}` or `{"decision":"approve","behavior":"bidirectional"}`; reject with `{"decision":"reject"}`. Only the requester can cancel their own pending request with `DELETE` on that path. Directional blocks requester → target; bidirectional blocks both. Pending requests block the draw until decided or cancelled. Decisions are notified privately; activity contains no reason or target selection.

**Pending repair and approval.** Response from `POST /groups/42/dropout` after successful automatic repair.

```json
{
  "participant_id": 14,
  "status": "pending_approval",
  "outcome": "withdrawn",
  "draw_version_id": 7
}
```

While pending, `GET /groups/42/assignment` returns **409** with `{"detail":"Assignments are unavailable until the draw is approved."}`. `GET /groups/42/draws/pending` returns safe metadata only:

```json
{"draw_version_id":7,"status":"pending_approval","participant_count":3,"created_at":"2026-12-18T08:30:00Z"}
```

The organiser approves version 7 with `POST /groups/42/draws/7/approve` (no body required). The exact response is `{"group_id":42,"status":"drawn"}`. Reject with `POST /groups/42/draws/7/reject`; the response is `{"group_id":42,"status":"needs_repair"}`. Impossible repair remains `needs_repair`. Stale and duplicate decisions return **409**. Pending metadata and both decision routes are organiser-only; none returns a candidate mapping.

**General redraw.** The organiser sends `{"confirmed":true,"reason":"A participant requested a fresh draw.","expected_draw_version_id":7}` to `POST /groups/42/redraw`. It requires the current approved version and current restriction finalisation. The matcher must find a different valid overall mapping; on success it immediately supersedes version 7 and activates a new version. If there is no alternative, it returns **409** without changing the current draw. The reason is internal only. Gift progress is carried only for unchanged giver-recipient pairs. Participant requests use `POST /groups/42/redraw-requests` with no body and return `{"id":31,"status":"pending","created_at":"2026-12-18T08:30:00Z"}`. Use `/redraw-requests/mine` for own pending requests; only the organiser lists/reviews all. Approval/rejection through `PATCH /groups/42/redraw-requests/31` only resolves the request; it never redraws automatically.

**Dropout rematch.** A post-draw departure immediately invalidates assignments and runs a fresh randomized matching across all remaining active participants (the backend may prefer legal old pairs while solving). A successful response uses `repair_method: "fresh"` and status `pending_approval`; an impossible rematch leaves `needs_repair`. This is separate from general redraw: dropout changes the roster and requires a separate organiser approval plus current restriction finalisation before assignments return. Recovery restrictions must be updated through the organiser restrictions endpoint, finalised, and then used for a retry; `recovery_pairs` on the draw request may only repeat the already-saved pair list.

**Private progress.** `PUT /groups/42/assignment/progress` sends `{"draw_version_id":7,"status":"wrapped"}` on behalf of the signed-in giver. The response is `{"draw_version_id":7,"status":"wrapped"}`. `GET` on the same path returns that shape for the caller's current assignment only. Status values are `planning`, `purchased`, `wrapped`, `ready_to_give`. Validate that version 7 is still current and treat stale writes as **409**. The server preserves progress only for an unchanged giver-to-recipient pair across recovery and resets changed pairs to `planning`. Progress is unavailable during pending approval or repair.

**Ownership, invitations, and notifications.** Send `{"organiser_participant_id":11}` to `POST /groups/42/ownership`. The server resolves that membership to its account and returns the updated summary. `PUT /groups/42/invitation` accepts `{"expires_at":"2026-12-19T12:00:00Z"}` and returns `{"invitation_code":"ABCDEF0123456789","expires_at":"2026-12-19T12:00:00Z","status":"active"}`. Build the link with the existing helper. The invited account sends `{"invitation_code":"ABCDEF0123456789"}` to `POST /groups/join`. Only the organiser can read the usable code in the summary or invitation endpoint. An expired or revoked response has `invitation_code: null`. The activity feed returns safe lifecycle events to active members. Notification pages use `{"notifications":[{"id":301,"type":"draw_active","group_id":42,"created_at":"2026-12-18T16:00:00Z","read_at":null}],"next_before_id":null}`. Mark one read with `PATCH /notifications/301` and `{"read":true}`; mark all with `PATCH /notifications/read-all`. The [API contract](API_CONTRACT.md#activity-and-notifications) defines event and notification privacy.

**Reminder preferences.** `GET /notifications/preferences` returns `{"wishlist_reminders_enabled":true,"gift_deadline_reminders_enabled":true,"event_day_reminders_enabled":true}` by default. `PATCH /notifications/preferences` accepts a non-empty subset such as `{"gift_deadline_reminders_enabled":false}` and returns the complete object; omitted values are unchanged. Empty, null, unknown or non-boolean values return **422**. These settings are private to the signed-in account. The backend scheduler sends wishlist and gift-deadline reminders at 9 AM local time one day before each configured deadline, and the event-day reminder at 9 AM on the exchange date. Completed wishlists, inactive participants and disbanded exchanges are skipped. The frontend only manages preferences and displays private notifications; it does not schedule reminders itself.

## Authentication, errors, and adapter work

- Use `http://127.0.0.1:8000` for the local API and `http://localhost:5173` for the current CORS origin. Send the access token in `Authorization: Bearer <token>`. Current login returns `access_token`, `token_type` and `expires_in: 1800`. Bootstrap the auth context with `GET /me`. The configured origin supports PATCH and DELETE.
- On **401**, clear the session and account-scoped state. Incorrect login credentials remain **401**. Treat **403** as a known member lacking a role or permission, **404** as missing or inaccessible membership/resource, **409** as state conflict, duplicate, stale version, or unavailable draw, and **422** as invalid input. Current errors use a `detail` string or a field-error array; there is no stable error `code` field. Expired and revoked invitations return the same **404** as an unknown code. Active members receive **409** on an archived group's live routes and can load authorized archive history.
- Keep camelCase translation in one adapter. Keep role decisions and ownership checks on the server. Replace browser storage of mock match maps and private restriction collections with scoped API reads. Keep bearer tokens and private responses out of logs and application caches. Purge displayed recipients on withdrawal, `pending_approval`, `needs_repair`, archival, or any assignment **409**. Refetch after recovery approval or a membership change.
- Fetch protected avatar media with authorization and hand a temporary object URL to the renderer. Revoke it when replaced or unmounted. If the photo cannot load, pass the stored fallback ID to `AvatarArt`. Check file size and decoded image type server-side and strip embedded metadata. Keep image bytes in the local storage adapter and only the file reference in SQLite.
- Treat invitation codes and link tokens as credentials. Redeem tokens in an authenticated request body, keep them out of logs and analytics, and clear the token from the visible route after use. Rotating a token revokes its predecessor. Active membership and the replacement gate are enforced server-side during redemption.

### Smallest adapter changes

| Area | Required integration change |
| --- | --- |
| Auth form and context | Keep the context method names. Align the signup password field, validation and copy to the backend’s **12–128** characters. The mock minimum is **8**. Keep confirmation local. The backend signup name range is **1–100**. The current form requires at least **2**. Profile edits accept **2–80** Unicode code points. Use the same counting rule in the adapter rather than JavaScript UTF-16 length. Existing valid names are retained until edited. |
| Session lifecycle | Replace the browser verifier and `{id}` session shortcut with JWT-backed requests. Add a bootstrap loading state to `ProtectedRoute` so it waits for `GET /me`. Prefer memory for credentials. If same-tab reload persistence is needed, explicitly agree on tab-scoped `sessionStorage` with the existing expiry. Keep mock verifiers and accounts in demo mode and tokens scoped to the session. Await logout where navigation follows it. |
| Profile page and header | Keep `AvatarArt` and the ten picker options. Change `Profile.jsx` to hold a `File` plus a preview URL and await save/remove before showing success. Pass `avatarData` as an image source and restore the last selected Christmas avatar on removal. Email and password editing stay outside this implementation slice. |
| Dashboard, create/join and detail | Await service reads and mutations in the existing screens, using loading/error states instead of querying during render. Keep routes as string IDs and resolve writes using numeric `participantId`. Prefer server `is_organiser` for actions. Read `participant_count` for dashboard cards. Align the current budget form’s **1–1,000,000** with the server’s **0.01–999999.99** and two-decimal precision. Translate create and edit fields to the implemented metadata fields. |
| Gift deadline and notifications | Map an optional `giftPreparationDeadline` to `gift_preparation_deadline`. Read and partially update reminder toggles through `GET/PATCH /notifications/preferences`; omitted booleans stay unchanged. Display backend reminder notifications from `/notifications` and do not schedule them in the browser or disable essential draw/approval alerts. |
| Wishlists and restrictions | Map `product_url → productUrl`, `estimated_price → estimatedPrice`, `legacy_details → legacyDetails`, `completed_at → completedAt`, `excluded_participant_ids → excludedParticipantIds`, and `submitted_at → submittedAt`. Keep item IDs distinct from membership IDs and use the roster for selectors. Use separate save and complete actions, allow empty completion and refresh status after writes. Clear private data on departure, archive, or sign-out. Treat deadline **409** as a blocked write and preserve the read view. Let server permissions determine whether a late replacement can write. |
| Invitations | The form’s `maxLength=12` rejects a valid 16-character backend code. Set `maxLength=16` and validate 16 hexadecimal characters. Keep the same query parameter and join JSON body. Keep the protected return-to flow. Render the invite panel only when the caller can actually share an invitation. Keep `SANTA25` in mock mode only. |
| Draw, archive and private data | Move matching out of the live frontend service. Refresh group detail after mutations instead of returning a local exchange snapshot. Add a pending-approval view with organiser-only approve/reject actions, and a needs-repair view. Render assignment and gift-progress panels only for `drawn`; use the caller-only assignment/progress routes. Keep archives metadata-only and remove any requirement for exchange-wide assignments or other accounts’ private selections. Route owner transfer targets through `participantId`. Use archive list/history routes and handle **404** for inaccessible views. |

The existing service tests exercise the local prototype. Keep that sandbox for fixture coverage if useful, and add adapter tests for HTTP shapes, status translation and removal of mock-only data from API mode.

## Migration and compatibility strategy

Milestone 1 applies [migration 006](migrations/006_profiles_sessions.sql) transactionally. Milestone 2 applies [migration 007](migrations/007_exchange_management.sql) transactionally after version 6. Preserve primary keys, account hashes, participants, organiser pairs, and local data. Rehearse every migration on isolated copies before applying it to the existing database.

| Migration area | Additive plan and cutover |
| --- | --- |
| Profile and sessions | Implemented a preset fallback and optional photo key on users, plus revocable session records. Existing identity and login fields remain. Pre-migration JWTs require a new login. |
| Wishlist and restriction preferences | [Migration 008](migrations/008_participant_preferences.sql) adds item rows, scoped directional rows, completion timestamps and an approved-replacement preparation marker. Legacy text remains intact and is readable as `legacy_details`. Organiser pairs remain in their existing table. Existing activity records keep their IDs and timestamps. |
| Draw versions | [Migration 009](migrations/009_draw_versions.sql) adds immutable versioned assignment rows, current/pending/recovery references, a roster revision, and private gift-progress rows. Backfill only complete, valid legacy draws as active approved versions. Invalid legacy draws are marked `needs_repair` and remain unavailable. Existing assignments are retained as a compatibility mirror of the active approved version. The legacy draw trigger is removed. |
| Exchange settings, invitations and lifecycle | Implemented additive description, currency, time zone, deadlines, expiry, revocation and archive fields. Existing codes have no expiry until regenerated. Retired codes are recorded by hash. |
| Gift progress | Implemented in migration 009, keyed to draw version and giver-recipient pair. Only the active giver can read or change their progress. |
| Activity and notifications | Migration 009 extends safe activity event types for draw lifecycle and replacement recovery. [Migration 010](migrations/010_notifications.sql) adds private notification rows and per-user deduplication while preserving all activity, account and exchange rows. Activity and notification payloads omit private mappings, restriction selections, credentials and gift progress. |
| Restriction requests | [Migration 011](migrations/011_restriction_requests.sql) adds indexed, same-exchange request records with decision constraints and extends activity/notification types while preserving existing event and notification rows. Approved request rules remain separate from personal and organiser-entered restrictions. |
| Restriction finalisation | [Migration 012](migrations/012_restriction_finalisation.sql) adds persisted finalisation timestamp/revision fields, backfills valid active draws, and invalidates finalisation when the roster or effective restriction-request/rule data changes. |
| General redraw and redraw requests | [Migration 013](migrations/013_general_redraw.sql) adds indexed participant requests, internal redraw reasons, and the draw-redrawn, invalidation, and request notification/event types. Existing activity, notification, assignment and progress rows are preserved. |
| Scheduled reminders and notification preferences | [Migration 014](migrations/014_scheduled_reminders.sql) adds the optional gift-preparation deadline, account-private preference rows, and uniquely keyed reminder delivery state. It rebuilds notifications with nullable `activity_id` for private reminders, preserving all existing notification IDs, event links, dedupe keys, timestamps and read states. |
| Draw-version activity references | [Migration 015](migrations/015_draw_version_activity.sql) adds nullable, indexed `exchange_activity.draw_version_id` with draw-version and same-group integrity checks. Existing activity rows are preserved with null references. |

**Publication rule.** A post-draw withdrawal deactivates membership, invalidates the approved current version, and tries a fresh full-roster rematch in one write transaction. Only candidates that satisfy the current roster and effective restrictions are stored; dropout candidates remain unavailable until separately approved. General redraw supersedes and activates atomically only after verifying the expected current version and finding a different complete matching. Keep all previous versions internally. SQLite remains the local adapter, with an explicit transaction boundary for future storage adapters.

**Compatibility.** Existing group IDs, owner-only legacy wishlist responses, organiser-pair responses and assignment payloads remain compatible. Initial draws become active immediately; dropout recovery now requires organiser approval before assignments are available. The archive status value is `disbanded`.

## Confirmed implementation order

- [x] **Alignment review.** Pin the actual frontend source, verify exports and call sites, and distinguish mock behaviour from backend and agreed product behaviour.
- [x] **1. Profile and authentication backend.** Implement revocable sessions, protected profile edits, avatar fallback and photo storage. Keep the token envelope and existing accounts. Automated tests cover login, expiry, multipart save/removal, logout and all ten avatars. Frontend wiring follows the adapter notes above.
- [x] **2. Exchange management backend.** Settings and deadlines, transfer, archives, 16-character invitation lifecycle, scoped roster photos and safe activity.
- [x] **3. Structured wishlists and private restrictions.** Item CRUD, member reads, completion, scoped replacement preparation and combined matching rules are implemented.
- [x] **4. Draw versions and recovery.** Add atomic invalidation, pending approval, stale-approval protection and versioned recovery with targeted replacements.
- [x] **Private gift progress.** Add giver-only progress on the approved version, preserving it for unchanged pairs and resetting changed recipients.
- [x] **5. Activity and notifications.** Add the active member-scoped activity feed, account-private notification list/count/read routes, repair and approval alerts, and draw-active notifications.
- [x] **6. Restriction request and approval workflow.** Add private requests, organiser decisions, matching integration, draw finalisation gating, safe activity and private notifications.
- [x] **7. General redraw and participant redraw requests.** Add confirmed version-aware organiser redraw, private request/review lifecycle, and fresh full-roster dropout rematching.
- [ ] **Frontend integration.** Add the async activity and notification adapter and UI; the inspected prototype has no HTTP adapter for these endpoints.

Initial draws activate immediately. Rejecting a repaired candidate returns the exchange to `needs_repair`; the organiser can change eligible recovery inputs and retry.
