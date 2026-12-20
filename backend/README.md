# Secret Santa backend

For frontend integration, use the [API contract](API_CONTRACT.md). The local server is at `http://127.0.0.1:8000` and accepts browser requests from `http://localhost:5173`.

## Automated verification

Run the full backend suite from the Robloxie repository root in PowerShell.

```powershell
.\.venv\Scripts\python.exe -B -m unittest discover -s backend -v
```

Run only the complete exchange workflows with `-p test_workflow.py` before `-v`. [test_workflow.py](test_workflow.py) covers signup and login, draw, dropout, replacement and recovery. Use `-p test_profiles.py` for the Milestone 1 profile, image validation and session tests. These tests use temporary SQLite databases, signing keys and photo directories. The full suite includes the existing groups, matching and Lambda handler tests. It needs no running server and leaves the normal database and accounts untouched.

Use `-p test_exchange_management.py` for the Milestone 2 HTTP tests. They cover deadline boundaries, ownership permissions and concurrent transfers, archive privacy, invalid and rotated invitations, replacement joining, scoped photos, and rollback when an activity write fails.

Use `-p test_preferences.py` for the Milestone 3 tests. They use isolated SQLite databases to exercise item CRUD, member permissions, submission, deadlines, draw and both repair methods, replacement preparation, and migration integrity.

Use `-p test_draw_versions.py` for draw-version HTTP and migration tests. These cover draw invalidation and pending approval, organiser privacy, stale and concurrent decisions, private progress, active version summaries, aggregate progress privacy, activity version references, migration backfill and rollback on temporary SQLite databases.

Use `-p test_activity_notifications.py` for Milestone 5 activity-feed permissions, private notifications, read/unread operations, deduplication, and schema migration/rollback.

Use `-p test_draw_versions.py` and `-p test_database.py` for Milestone 7 redraw requests, version-aware general redraw, dropout rematching, assignment-progress preservation and migration integrity.

Use `-p test_reminders.py` for reminder time zones, preference privacy, missed/obsolete reminders, concurrent deduplication, deadline changes, and migration integrity.

## Run the local FastAPI server

Run these commands in PowerShell from the Robloxie repository root. Create the virtual environment first if `.venv` is missing.

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install --upgrade pip
.\.venv\Scripts\python.exe -m pip install -r .\backend\requirements.txt
```

Generate the local JWT signing key once. This command skips creation when the key file already exists, so restarting the server keeps existing tokens valid until they expire. Keep the key private. Git ignores the `backend/secrets/` directory.

```powershell
if (-not (Test-Path -LiteralPath .\backend\secrets\jwt.key)) {
    @'
from pathlib import Path
from secrets import token_hex

path = Path("backend/secrets/jwt.key")
path.parent.mkdir(exist_ok=True)
with path.open("x", encoding="ascii") as key_file:
    key_file.write(token_hex(32))
'@ | .\.venv\Scripts\python.exe -B -
}
```

Start the server. Use **Ctrl+C** in its terminal before starting another instance on the same port.

```powershell
.\.venv\Scripts\python.exe -m uvicorn backend.main:app --host 127.0.0.1 --port 8000
```

Startup applies the base [schema.sql](schema.sql) and versioned migrations in [migrations/](migrations/) to `backend/secret_santa.sqlite3`. Existing users and group data stay in the same file. [database.py](database.py) enables foreign keys and starts a SQLite write transaction before each mutation that depends on current state. The schema is version 15. Migration 013 adds participant redraw requests and internal general-redraw reasons. Migration 014 adds the optional gift-preparation deadline, private notification preferences, persistent reminder delivery state, and allows private reminder notifications without shared activity links; existing notification records are preserved. Migration 015 adds nullable draw-version references to activity with same-group integrity checks, preserving prior events. Schema version 6 added avatar settings and sessions. [Migration 007](migrations/007_exchange_management.sql) adds exchange settings, archiving, invitation lifecycle and activity. [Migration 008](migrations/008_participant_preferences.sql) adds structured wishlist items and private directional restrictions. [Migration 009](migrations/009_draw_versions.sql) adds historical draw versions and giver-only gift progress. [Migration 010](migrations/010_notifications.sql) adds account-private notifications and deduplication. Existing exchange currency and invitation expiry remain unset, with UTC used for deadlines until changed. [auth.py](auth.py) handles signup, sign-in, token validation and logout. [profiles.py](profiles.py) serves the profile routes. [profile_photos.py](profile_photos.py) validates and stores the image files.

### Database tables

| Table | What it stores |
| --- | --- |
| `users` | Profiles with a unique, case-insensitive email, an Argon2id password hash, a preset avatar fallback and an optional photo key. |
| `auth_sessions` | Revocable login sessions with a user ID and expiration time. |
| `groups` | Exchange settings, calendar deadlines including optional gift preparation, time zone, organiser, current invitation, draw state, and optional archive metadata. A group name is unique per organiser. |
| `participants` | Group memberships and active status. A user can join a given group once. |
| `wishlists` | One wishlist per participant. |
| `wishlist_items` | Structured items owned by a participant, with a stable numeric item ID and estimated prices stored as cents. |
| `restrictions` | Forbidden pairs within a group. IDs are stored in ascending order so a pair has one representation. |
| `personal_restrictions` | Directional giver-to-recipient exclusions, with both participant IDs constrained to the same exchange. |
| `assignments` | Giver-to-recipient matches within a group. Each giver and recipient appears at most once per group, and self-assignments are rejected. |
| `draw_versions` | Version metadata and lifecycle state: active, pending approval, superseded or rejected. |
| `draw_version_assignments` | Private immutable mapping rows for each draw version. No public API exposes complete or historical mappings. |
| `gift_progress` | Private giver progress associated with a version and exact giver-recipient pair. |
| `notifications` | Per-account private notification records, optionally linked to safe activity events, with read timestamps and per-user deduplication keys. Reminder notifications have no shared activity link. |
| `notification_preferences` | Account-private reminder toggles. Missing rows use enabled-by-default preferences; essential draw/approval notifications are not configurable. |
| `reminder_deliveries` | Persistent per-group, per-account and per-reminder deduplication state with the applicable deadline date and delivery/skip result. |
| `redraw_requests` | Participant-owned redraw request lifecycle records, with one pending request per participant and exchange. |
| `retired_invitation_codes` | Hashes of replaced codes. The generator checks these to avoid reviving an old link. |
| `exchange_activity` | Privacy-safe lifecycle events with actor, optional affected member, timestamp and nullable draw-version reference. Each event commits with its operation; no assignments, restrictions, wishlist content, redraw reasons, or progress are stored in event details. |

[groups.py](groups.py) handles groups, personal wishlists, and organiser-only forbidden pairs. [exchanges.py](exchanges.py) connects those records to the matching and dropout algorithms. The API reveals each active member's own recipient. Aditi can find the JSON shapes, permissions, and recovery steps in the [API contract](API_CONTRACT.md).

### Milestone 1 profile integration

- `GET /me` returns `id`, `name`, `email`, `avatar`, `avatar_url`, and `avatar_fallback`. A preset profile defaults to `{"avatar":"tree","avatar_url":null,"avatar_fallback":"tree"}` for its avatar fields.
- `PATCH /me` accepts JSON such as `{"name":"Sasmita Rao 🎄","avatar":"reindeer"}`. `PUT /me/avatar/photo` accepts a raw JPEG, PNG, or WebP in the multipart `file` field, with optional `name` and `avatar_fallback`. `DELETE /me/avatar/photo` restores the fallback.
- Fetch `avatar_url` from the API origin using the owner's bearer token and pass a temporary object URL to the avatar renderer. The app saves only sanitized PNG files in `backend/secrets/profile_photos/`, outside SQLite and ignored by Git. The server applies the 2 MiB limit before reading the original file into the image processor.
- `POST /logout` returns **204**, then the revoked token returns **401**. Other sessions stay active. Anyone using a token issued before the migration needs to sign in again. Registration still requires a password of at least 12 characters.

See the [exact profile formats and status codes](API_CONTRACT.md#profile-and-avatar-formats) and [frontend adapter notes](FRONTEND_ALIGNMENT.md#authentication-errors-and-adapter-work).

### Milestone 2 exchange integration

- Use `POST /groups` to create and `PATCH /groups/{group_id}` to edit metadata. Wishlist, optional gift-preparation, restriction and draw deadlines are calendar dates inclusive in the exchange's IANA time zone. Restrictions and wishlists are still the existing resources.
- Transfer with `POST /groups/{group_id}/ownership` and `{"organiser_participant_id":11}`. The previous organiser may then withdraw normally. Account UUIDs identify people and numeric participant IDs identify memberships.
- Disband with `POST /groups/{group_id}/disband`. Current and former members use `GET /groups/archived` and `GET /groups/{group_id}/history` for safe metadata and activity. Assignment and group-photo access stop immediately.
- Inspect, regenerate and revoke through GET, PUT and DELETE on `/groups/{group_id}/invitation`. Aditi's join form should accept 16 hexadecimal characters and keep the existing `/exchange/join?code=…` URL and join request. The code's status and the group's draw status both matter.
- Roster responses include the public display name, account and membership IDs, and safe avatar fields. Fetch roster photo URLs with the current bearer token and release the temporary object URL when the roster changes or the view closes.

[exchange_settings.py](exchange_settings.py) shares create/edit validation and invitation rules. [exchange_management.py](exchange_management.py) handles lifecycle and access checks. [exchange_activity.py](exchange_activity.py) appends safe events using the caller's transaction. SQLite and file-based photos are local storage. A shared deployment needs a shared database and private, access-controlled photo storage. See the [exact API formats](API_CONTRACT.md#groups) and [frontend mappings](FRONTEND_ALIGNMENT.md#service-operations-and-endpoint-coverage).

### Milestone 3 wishlist and restrictions integration

[Migration 008](migrations/008_participant_preferences.sql) adds item and personal restriction tables, per-participant completion timestamps and the replacement preparation marker. It extends the activity event types while preserving the existing records. Previous wishlist text is kept intact. No items or submissions are inferred during migration.

- Use GET and POST on `/groups/{group_id}/wishlist/items` to load your wishlist and create an item. PATCH and DELETE on `/groups/{group_id}/wishlist/items/{item_id}` edit or remove an item you own. Use `{"name":"Blue mug","priority":"would_love","estimated_price":"450.00"}` as an example item. Read a fellow active member's wishlist through `/groups/{group_id}/participants/{participant_id}/wishlist`. Complete your wishlist with POST to `/groups/{group_id}/wishlist/complete`.
- Use GET and PUT on `/groups/{group_id}/restrictions/me` for your own selections, for example `{"excluded_participant_ids":[11]}`. POST to `/groups/{group_id}/restrictions/me/submit` to mark readiness. Both completion actions support empty preferences. Organisers use `GET /groups/{group_id}/restrictions/completion` for status, including when they also have their own personal list.
- Deadlines apply to preference writes. Approved replacements who join during repair can prepare their own preferences after the deadlines until recovery succeeds. Existing members remain subject to their original deadlines. Recovery combines organiser pairs and saved personal directional rules, and changing organiser pairs leaves personal rules intact. [preferences.py](preferences.py) handles preference access, validation and completion activity.

See the [exact response bodies and errors](API_CONTRACT.md#personal-wishlist) and [adapter fields](FRONTEND_ALIGNMENT.md#authentication-errors-and-adapter-work).

### Milestone 4 draw versions, approval, and progress

Schema version 9 migrates complete, valid legacy draws into an active version and seeds each giver's progress to `planning`. Legacy assignment rows are preserved as the compatibility mirror for the active version. Incomplete or invalid draws are marked `needs_repair` and remain unavailable. Migration 009 also extends activity types while preserving existing event IDs and timestamps. The migration is rehearsed by automated tests against temporary databases; startup is the point at which a local installation applies it.

- Initial organiser draws stay immediately active and return `{"group_id":1,"status":"drawn"}`.
- A post-draw departure invalidates the current version and hides all assignments immediately. Direct repair is attempted before backtracking, preserving valid pairs where possible. A successful candidate puts the exchange into `pending_approval`; an impossible repair leaves it at `needs_repair`.
- The organiser reads metadata only through `GET /groups/{group_id}/draws/pending`. Approve or reject with `POST /groups/{group_id}/draws/{draw_version_id}/approve` or `/reject`. Approval revalidates the candidate atomically; rejection returns the exchange to `needs_repair`. A stale candidate returns **409** and cannot be activated.
- Only the authenticated giver uses `GET/PUT /groups/{group_id}/assignment/progress`. The accepted progress states are `planning`, `purchased`, `wrapped`, and `ready_to_give`. Progress is carried forward only when a repaired draw preserves the exact giver-recipient pair; changed recipients reset to `planning`.
- Group summaries expose only nullable `active_draw_version_id`, and only while a draw is active. The organiser may use `GET /groups/{group_id}/gift-progress/summary` for aggregate counts; the response never identifies givers or recipients.
- A replacement starts with their own empty preferences, can prepare them after deadlines while approved for recovery, and never inherits a departed member's private data. Successful replacement recovery also requires organiser approval.
- Shared history contains privacy-safe activity metadata only; the active feed and notification routes are described below.
- Draw activity includes the relevant nullable `draw_version_id`; non-draw activity uses `null`. This metadata does not expose assignments or historical mappings.

### Milestone 5 activity and notifications

The existing activity table now powers `GET /groups/{group_id}/activity`, available to active members of a non-disbanded exchange. It returns lifecycle events in chronological order and only public event metadata. Disbanded exchanges use their authorized archive history instead.

- Join, departure, ownership transfer, disband, wishlist completion, initial draw, invalidation, repair attempt, pending approval, approval/rejection and replacement recovery are recorded through the existing transaction-bound activity recorder.
- Private notifications are exposed through `GET /notifications`, `GET /notifications/unread-count`, `PATCH /notifications/{notification_id}` with `{"read":true}`, and `PATCH /notifications/read-all`.
- The organiser receives `approval_required` when a candidate awaits approval and `repair_required` when recovery remains necessary. Active members receive `draw_invalidated` after dropout and `draw_active` when an initial draw, general redraw or approved recovery becomes active.
- Responses contain no actor identity, assignments, restrictions, wishlist content or gift progress. Notifications are committed atomically with the related activity and domain mutation; unique per-user event/deduplication constraints prevent repeats on retries.
- Notification lists are newest-first and support `limit` (default 50, maximum 100) and exclusive `before_id` pagination. Notifications remain account-private after departure or disband.

See the exact [activity and notification contracts](API_CONTRACT.md#activity-and-notifications) and [frontend adapter mappings](FRONTEND_ALIGNMENT.md#service-operations-and-endpoint-coverage). Notification UI and the frontend HTTP adapter are not implemented in the inspected frontend branch.

### Milestone 7 general redraw and requests

- Organisers call `POST /groups/{group_id}/redraw` with `{"confirmed":true,"reason":"...","expected_draw_version_id":7}`. It requires a current active approved draw and explicit restriction finalisation. The matcher must find a different valid overall assignment; success immediately supersedes the old version and activates a new one. If no alternative exists, **409** leaves the existing draw untouched.
- Participant redraw requests are created without a body at `POST /groups/{group_id}/redraw-requests`. Participants can list/cancel only their own pending request; organisers can list all and decide via `PATCH`. Approval records a decision only and never triggers a redraw automatically.
- Dropout now invalidates assignments immediately and computes a fresh matching across all remaining active participants. A successful candidate is `pending_approval`; an impossible rematch leaves `needs_repair`. This differs from general redraw, which leaves the active roster intact and activates immediately. Dropout approval separately requires organiser review and current restriction finalisation.
- `draw_invalidated` notifications go to remaining active members; organisers receive redraw-request alerts and requesters receive private decisions. Request and redraw reasons, assignment mappings, personal selections and progress are omitted from shared activity and notifications.
- Migration 013 adds the request table, indexes and internal `draw_versions.redraw_reason` column. Existing activity, notifications, versions, assignments and gift progress are preserved.

See [general redraw and request JSON](API_CONTRACT.md#organiser-general-redraw) and the [frontend adapter mappings](FRONTEND_ALIGNMENT.md#service-operations-and-endpoint-coverage).

See [draw-version request/response shapes](API_CONTRACT.md#draw-versions-assignment-and-dropout) and the [frontend adapter requirements](FRONTEND_ALIGNMENT.md#smallest-adapter-changes).

### Milestone 8 scheduled reminders and preferences

- Organisers may set or clear `gift_preparation_deadline` in group create/edit requests. It must be on or before the exchange date and, when a draw deadline exists, on or before that date.
- The FastAPI lifecycle starts one lightweight local scheduler and stops it cleanly at shutdown. It polls every 30 seconds using each exchange's configured IANA time zone: wishlist and gift-preparation reminders run at 9 AM the day before their deadlines; event-day reminders run at 9 AM on the exchange date.
- The scheduler skips completed wishlists, inactive participants, disabled reminder types and disbanded exchanges. On restart it processes missed reminders only through the relevant deadline/event date, and it reads current settings so changed deadlines do not trigger obsolete schedules.
- `GET/PATCH /notifications/preferences` reads and updates the authenticated account's `wishlist_reminders_enabled`, `gift_deadline_reminders_enabled`, and `event_day_reminders_enabled` booleans. Each defaults to true. Essential invalidation, approval and repair notifications are not affected by these settings.
- Reminder delivery state and notification insertion share a SQLite write transaction and unique key, so restarts and concurrent scheduler passes cannot duplicate a reminder. Reminder notifications are private, have no shared activity row, and contain no assignment mapping, restriction selection or gift progress.
- Migration 014 adds the optional group deadline, preferences, delivery records and notification types while preserving prior data. Migration rehearsals and behavior tests use temporary SQLite files in `test_reminders.py`; the live database is not changed by the test suite.

See the exact [preference and notification payloads](API_CONTRACT.md#reminder-preferences) and [frontend adapter requirements](FRONTEND_ALIGNMENT.md#service-operations-and-endpoint-coverage).

### Test signup, login, and authentication in Swagger

1. Open [Swagger UI](http://127.0.0.1:8000/docs). Expand **POST /signup**, select **Try it out**, paste this JSON, and select **Execute**. Expect HTTP **201** and a profile containing `id`, `name`, and `email`. Passwords must be 12 to 128 characters. The email is stored in a case-insensitive form.

   ```json
   {
     "name": "Asha Rao",
     "email": "asha@example.com",
     "password": "DemoSanta!2026"
   }
   ```

2. Expand **POST /login**, select **Try it out**, paste the JSON below, and select **Execute**. Expect HTTP **200**, an `access_token`, `token_type` of `bearer`, and `expires_in` of `1800` seconds.

   ```json
   {
     "email": "asha@example.com",
     "password": "DemoSanta!2026"
   }
   ```

3. Copy only the value of `access_token`. At the top of Swagger, select **Authorize**, paste the token into **Value** without adding the word `Bearer`, select **Authorize**, then select **Close**. Swagger adds the authorization header.
4. Expand **GET /me**, select **Try it out**, and select **Execute**. Expect HTTP **200** with the signup profile fields plus avatar settings.
5. Repeat signup with the same email to see **409**. Change the login password to `Incorrect!2026` to see **401**. In the **Authorize** dialog, choose **Logout**, then run **GET /me** again to see **401**. A malformed or expired token also returns **401**. Log in again after the 30-minute expiration.

Use a fresh email if you want to repeat a successful signup. The sample credentials are for local testing.

### Test groups in Swagger

1. Log in as Asha using the authentication steps above and authorise Swagger with her token.
2. Open **POST /groups → Try it out**. Enter the JSON below and click **Execute**. Expect **201**. Copy `id`, `participant_id`, and `invitation_code` from the response. Use a fresh name if you already created this group.

   ```json
   {"name":"December gifts","budget":"750.25","exchange_date":"2026-12-20"}
   ```

3. In **Authorize**, log out as Asha. Register Dev with **POST /signup** using the JSON below if he is not registered. Log in with **POST /login** using Dev's email and password, then authorise Swagger with his token.

   ```json
   {"name":"Dev Shah","email":"dev@example.com","password":"DemoSanta!2026"}
   ```

   ```json
   {"email":"dev@example.com","password":"DemoSanta!2026"}
   ```

4. Open **POST /groups/join** and replace the example code with Asha's real `invitation_code`. Expect **201** and copy Dev's `participant_id`. Repeating the join returns **409**.

   ```json
   {"invitation_code":"ABCDEF0123456789"}
   ```

5. Run **GET /groups** as Dev, then run **GET /groups/{group_id}** with the ID from step 2. Expect **200** and a roster containing Asha and Dev. Dev's response has `invitation_code: null`.
6. Run **PUT /groups/{group_id}/wishlist** with the same group ID and this JSON. Expect **200**. Run **GET /groups/{group_id}/wishlist** to read it back as Dev.

   ```json
   {"details":"A paperback mystery or a blue mug"}
   ```

7. As Dev, run **GET /groups/{group_id}/restrictions** and expect **403**. Switch Swagger back to Asha's token. Run **GET /groups/{group_id}/wishlist** as Asha to check that it shows her own wishlist, or `{"details":null}` if she has not saved one.
8. As Asha, run **PUT /groups/{group_id}/restrictions**. Replace the two example numbers with Asha's and Dev's `participant_id` values. Expect **200**. Run **GET /groups/{group_id}/restrictions** to read the saved pair. To clear it, send `{"pairs":[]}` to PUT.

   ```json
   {"pairs":[[10,11]]}
   ```

### Test the exchange in Swagger with group 1

This walkthrough assumes group 1's original roster of **1, 2, 3, and 4**, with **1** as organiser, a forbidden pair of **1 and 2**, and status `open`. If its roster, restrictions, or draw status have already changed, create a fresh group and use its assigned IDs. Dropout changes the roster, so choose one dropout example or use a separate group to try both.

1. Log in as participant **1** with **POST /login**. Copy `access_token` into Swagger's **Authorize** dialog. Use **Try it out → Execute** for each request and enter `1` in the `group_id` field.
2. Call **GET /groups/{group_id}** and confirm `status: "open"` and four people on the roster. Call **GET /groups/{group_id}/restrictions** and confirm `{"pairs":[[1,2]]}`. Before drawing, **GET /groups/{group_id}/assignment** returns **409**.
3. Call **POST /groups/{group_id}/draw** with `{}`. Expect **200** with `{"group_id":1,"status":"drawn"}`. A second draw returns **409**.
4. Call **GET /groups/{group_id}/assignment** as participant **1**. Expect **200** with one recipient, whose ID cannot be **2**. Switch Swagger to participant **2**'s token and repeat. Their recipient cannot be **1**. Each response includes that recipient's wishlist, or `null` if they have not saved one.
5. Switch back to participant **1** to test removal as organiser. To test a **successful fresh rematch**, call **POST /groups/{group_id}/dropout** with `{"participant_id":2}`. Expect **200**, `status: "pending_approval"`, and `repair_method: "fresh"`. Assignment reads remain **409**. Read pending metadata with **GET /groups/{group_id}/draws/pending**, then approve its `draw_version_id` with **POST /groups/{group_id}/draws/{draw_version_id}/approve**. A repeated removal returns `already_withdrawn`. As a participant withdrawing themselves, send `{}` instead.
6. To test **recovery** from the original four-person draw instead of step 5, remove participant **4** with `{"participant_id":4}`. The remaining three include the forbidden **1–2** pair, which makes a valid draw impossible. Expect **200** with `status: "needs_repair"`, and **409** from assignment reads.
7. After step 6, call **POST /groups/{group_id}/draw** with `{"recovery_pairs":[]}` as participant **1**. This deliberately clears the original forbidden pair and creates a candidate for the three remaining participants. Expect **200** and `status: "pending_approval"`. Fetch pending metadata and approve the candidate before checking **GET /groups/{group_id}/assignment**.

### Recover by adding Maya and keeping the forbidden pair

This walkthrough requires `status: "needs_repair"` with the forbidden pair still saved. For the original group 1 example use `group_id=1` and pair `[1,2]`. If group 1 is already `drawn` or the pair was removed, use a separate group. Invite Aditi, Rahul, and Priya, set the pair between your own participant ID and Aditi's, draw once, then remove Priya. Use the new group's ID and the pair IDs from its roster.

1. In [Swagger UI](http://127.0.0.1:8000/docs), register Maya with **POST /signup**. Expect **201**. If this email already exists, use that account or pick a fresh email and use it consistently.

   ```json
   {"name":"Maya","email":"maya.replacement@example.com","password":"MayaDemo!2026"}
   ```

2. Authorise as the organiser. Run **GET /groups/{group_id}** and **GET /groups/{group_id}/restrictions**. Confirm `needs_repair` and the original pair, then copy the real `invitation_code`.
3. In **PUT /groups/{group_id}/replacement**, enter the group ID and this JSON. Expect **200** with `{"approved":true}`.

   ```json
   {"email":"maya.replacement@example.com"}
   ```

4. In **Authorize**, log out as the organiser. Use **POST /login** with Maya's email and password, then authorise with her `access_token`.

   ```json
   {"email":"maya.replacement@example.com","password":"MayaDemo!2026"}
   ```

5. In **POST /groups/join**, replace the sample invitation code below with the real code. Expect **201** and `status: "needs_repair"`. **GET /groups/{group_id}/assignment** still returns **409**.

   ```json
   {"invitation_code":"ABCDEF0123456789"}
   ```

6. Switch Swagger back to the organiser's token. Run **POST /groups/{group_id}/draw** with `{}` to keep the saved restrictions. Expect **200** and `status: "pending_approval"`. Run **GET /groups/{group_id}/restrictions** to confirm the original pair is still present. Fetch the pending draw metadata and approve that version. As Maya, run **GET /groups/{group_id}/assignment** and expect **200** with her recipient.

## Local data and security

- Git ignores the local SQLite database, its usual backups and journal files, the virtual environment, and `backend/secrets/`. Keep any exported bearer tokens under the ignored secrets directory. The backend issues tokens in response to login and keeps no token files.
- The backend hashes passwords with Argon2id, verifies signed JWTs with a 30-minute expiry, and sends `Cache-Control: no-store` on API responses. The frontend should keep tokens and private API responses out of logs and application-managed caches.
- The development server binds to loopback. Public deployment would require HTTPS, authentication throttling, and verified account emails before relying on email-based replacement approvals.

## Day 1 Lambda reference

The standalone Python Lambda function takes its inputs from a direct test event and returns a full assignment map. It keeps no state between calls and needs only the Python standard library. The local FastAPI exchange routes use the same algorithms with per-participant assignment access.

## How the algorithms work

1. **Draw.** Build a list of allowed recipients for each giver. Remove the giver from their own list and block both directions of each forbidden pair. Shuffle the order of the givers and each recipient list.
2. **Backtrack.** Pick the giver with the fewest unused options. Try one recipient and reserve them so nobody else can choose them. If that choice leaves someone without a valid option later, undo the choice and try the next one. If every choice fails, the function returns `no_matching`.
3. **Repair a dropout.** Suppose Asha was buying for Dev and Dev was buying for Maya. If Dev leaves, try assigning Asha to Maya and keep everyone else's match. If that would break a rule, run the search again for the remaining participants. The search tries existing valid assignments first, and may change several matches to find a solution.

“We shuffle the choices and assign one recipient at a time. When a choice blocks the rest of the draw, we undo it and try another. If someone drops out, we try changing just one person's recipient before recalculating the draw.”

## Event format

| Action | Required fields | Optional field |
| --- | --- | --- |
| `draw` | `participants`, an array of unique, case-sensitive string IDs | `forbidden_pairs` |
| `dropout` | `assignments`, the complete previous giver-to-recipient map, and `dropout`, the departing participant's ID | `forbidden_pairs`, using the same rules as the original draw |

Each forbidden pair is an array of two different IDs. A pair like `["Asha", "Dev"]` blocks Asha from drawing Dev and Dev from drawing Asha. Each person gives and receives exactly one gift. Separate gift-exchange cycles are allowed.

Success returns `ok: true`, `assignments`, and `method` (`direct` or `backtracking`). Failure returns `ok: false`, an `error` code (`invalid_input` or `no_matching`), and a readable `message`. A failed repair leaves the supplied draw unchanged.

## Deploy manually in the Lambda Console

1. Open **AWS Management Console → Lambda** and select **Asia Pacific (Sydney) — ap-southeast-2** in the Region picker.
2. Under **Functions** or **Event Functions**, choose **Create function → Author from scratch**. Enter `secret-santa-day1` as the function name, choose **Python 3.13**, and leave the architecture as **x86_64**. Use the default basic Lambda execution role and create the function. [AWS Lambda console setup](https://docs.aws.amazon.com/lambda/latest/dg/getting-started.html)
3. In the **Code** tab, use either of these ways to add the two source files.
   - **Paste in the editor.** Replace the contents of `lambda_function.py` with [lambda_function.py](lambda_function.py). In the same directory in the file explorer, create `matching.py` and paste in [matching.py](matching.py). Choose **Deploy**. [Editing Python code in Lambda](https://docs.aws.amazon.com/lambda/latest/dg/lambda-python.html)
   - **Upload a ZIP.** From the repository root, run the PowerShell command below. Under **Code source**, choose **Upload from → .zip file → Upload**, select `secret-santa-day1.zip`, then choose **Save**. Both Python files must be at the ZIP root. [Lambda ZIP upload](https://docs.aws.amazon.com/lambda/latest/dg/configuration-function-zip.html)

     ```powershell
     Compress-Archive -LiteralPath .\backend\lambda_function.py,.\backend\matching.py -DestinationPath .\secret-santa-day1.zip
     ```

4. On **Code → Runtime settings**, verify the handler is `lambda_function.lambda_handler`. If needed, choose **Edit**, enter that value, and save. [Python handler names](https://docs.aws.amazon.com/lambda/latest/dg/python-handler.html)
5. Open the **Test** tab, choose **Create new event**, give it a name, and replace the example JSON with one of the files below. Choose **Test** and expand **Execution result → Details**. If you save an event for reuse, choose **Private**. [Testing in the Lambda Console](https://docs.aws.amazon.com/lambda/latest/dg/testing-functions.html)

| Sample event | Expected result |
| --- | --- |
| [draw.json](events/draw.json) | `ok: true`, `method: backtracking`, and four valid assignments. The exact draw can vary. |
| [dropout-direct.json](events/dropout-direct.json) | `ok: true`, `method: direct`, and Asha now buys for Maya. |
| [dropout-backtracking.json](events/dropout-backtracking.json) | `ok: true`, `method: backtracking`, and four valid assignments. |
| [impossible.json](events/impossible.json) | `ok: false`, `error: no_matching`. This is a normal function response, so Lambda can report a successful invocation. |
