# Hosted deployment and helper operations

## Release branch

Use the original checkout on local `main`. Run the release checks there and
push `main` to deploy directly to production. Vercel automatic Git deployments
are enabled for `main` only.

## Persistent VM browser relay

Apply migration 0017 before deploying the website and updating the VM helper.
The two private relay endpoints run in London near the database. The viewer
receives encrypted frames and acknowledgements through an HTTPS event stream.
The helper uses a separate outbound stream for input notifications while a
viewer is connected. Database notifications contain no commands or images.
Both endpoints retain polling for reconnection or missed events. Existing
pairing and stale-frame validation still govern input. The pinned VM accepts shared
viewer input. Unpinned helpers retain exclusive manual-control leases.

## End-of-session reliability 1.0.52 (18 November 2026)

No database migration. Helper 1.0.52 reconciles passive browser metadata with
one bounded Target.getTargets request on the existing heartbeat connection;
title-only changes no longer leave an event-only inventory stale. It never
reads page content, changes geometry or focuses a window for this check.

Both Operations output consumers preserve structured records between helper
events while retaining split stdout chunks. A question following progress
without a newline now reaches the shared desktop/mobile question state.
A fresh question after a coordinator timeout is visible; older timed-out or
terminally interrupted questions remain rejected.

Coordinate mode pauses explicitly if the active chat is absent, expired or
does not respond. It never silently performs the model's independent action
instead. Routine actions after a successful initial exchange remain automatic.
Setup explains the active chat requirement. No chat daemon or scheduler is added.

Ordinary Launch course/module labels are recognized. Unsupported script links
remain blocked with named, bounded diagnostics instead of an unexplained missing
control. The HP PageWide EOT launch remains a live-retest item: the publication
returned HTTP 403 without the user's closed authenticated course session, so
its exact missing selector/link cannot yet be verified. Do not call this resolved
or reopen the session without the user. The final test was stopped with the
normal close-browser job completed and helper idle; no assessment result changed.

## Selection lock hotfix (18 November 2026)

Browser inventory freshness must not disable course-tab selection or Start.
The guided Start workflow first queues signed list-tabs and detection, checks
the same live browser session/target and only then permits a course action.
Chrome can omit title-only Target events: Helper 1.0.51's passive inventory can
remain different from a successful tab snapshot. A stale indicator is not a
disconnected browser. Desktop/mobile regression covers tab, mode, tab changes
and ensures failed refresh never queues detection or learner work.

Helper 1.0.52 reconciles passive target metadata with bounded Target.getTargets
reads; retain on-return browser refresh and never resize/focus the course window.
Reproduction: an isolated title-only document.title update leaves the event-only
observer with the old title, while a fresh observer and raw target listing agree.

## Operations follow-up and genuine learning 1.0.51

Apply additive `0014_operations_followup.sql` before this web release. It adds
account-owned follow-up deadlines and passive browser inventory tokens. Existing
completed jobs are never backfilled. New successful tasks offer 20 seconds for
follow-up; trusted clicks, scrolling, touches and typing cancel on either device.
Mouse motion does not. Expiry rechecks ownership, exact live browser session,
pause, manual control, worker shutdown, newer work and the shared workflow under
locks before queueing the normal close. A suspended/offline page cannot close
on its own. Unknown close outcomes retain an explicit recovery message.

Normal setup uses selectable course/mode buttons, a full-width three-to-eight
line goal, a single Start and New task, and modal supporting details. Paused
sessions do not queue tab checks. Helper target events supply an inventory token;
one fresh comparison after returning to Operations refreshes changed tabs only.
The Start workflow still refreshes and revalidates its exact target before work.
Old open browser bundles need one reload for this release; later build changes
reload only a visible idle Task page outside text editing.

Publish/install Helper 1.0.51 with quiz-learn capability 7 for certification
sequencing, scoped Storyline narration collection, slide-identity panel memory,
bounded animation waits, one-question grouped-answer fallback and normal end
screen finalization. Captions are source-labelled evidence, never proof of
completion. Assessment manifests and out-of-publication references are excluded.
Verify the actual portal result after normal exits; never write invented scores.

## Operations question and selection fixes 1.0.49

Course tabs and work modes use selectable buttons; background tab checks no
longer collapse setup. Non-model questions contain only shared contract fields.
The server accepts and removes the legacy `kind: question` marker from already
open clients while still rejecting unknown fields. No migration is needed.
Install helper 1.0.49 for the corrected Saba action detection and clearer
unavailable-action diagnosis. CSS-only disabled split-button wrappers require
prerequisite/sequence evidence; native and explicit ARIA-disabled controls stay
blocked. Certification-wide genuine-learning orchestration remains a documented
follow-up; launch each intended module and verify the overview count afterward.

## Mobile Operations 1.0.48

Install helper 1.0.48 for the expanded browser navigation allowlist (Back,
Forward, Refresh). The website gates remote controls on this minimum version.
No database migration or new public connection is needed. New-task reset and
previous-task dismissal use the existing account-owned JSON draft.

Visible shared status polls every 2 seconds during work and 3 seconds otherwise,
including paused sessions; hidden clients retain the 60-second fallback. Session
retry is read-only and healthy context responses clear transient protection errors.
Viewer actions are bound to their endpoint instance. Missing acknowledgements
become an explicit uncertain state after 12 seconds, requiring reconnect/inspection;
commands are never automatically replayed. Float preview is view-only and releases
manual control first. Canvas video/system PiP is endpoint-local, feature detected,
and stops its tracks on close. Background preview is marked paused and its
controller lease is released; cross-app iPhone live video is not guaranteed.

## Mobile Operations and private browser relay

Apply additive `0013_mobile_operations.sql` **before** deploying this web
candidate. It adds account-owned RLS tables for shared Operations drafts,
request identities and ephemeral encrypted remote sessions; helper manual-lease
columns; and an atomic lease gate around the existing job-claim function.
It preserves existing job data and the prior claim implementation. Run the
normal parent-owned migration verification and release/dependency-audit gates;
the implementation fixtures do not validate a live database or grant release
approval.

Publish a matching helper containing `remote.ts` and `remote-browser.ts`, then
update the Windows helper before remote acceptance. Earlier helpers continue
ordinary jobs but cannot answer the new private-browser endpoint; the viewer
reports missing helper support rather than pretending to be connected.
The bundled automation root must still contain `lib/browser-tabs.js`,
`lib/stable-viewport-capture.js`, `lib/course-launch.js`, Playwright and sharp.
No new port, public CDP exposure, credentials, environment secret or inbound
Windows connection is required. Do not restart/install over a live course for
fixture verification.

Operations drafts use per-helper/browser-session revisions and client identity;
pending local edits survive delayed responses and revision conflicts.
Only one client may orchestrate a task at once. Request reservations are
persisted before side effects; a crashed/uncertain request fails closed instead
of creating another job. Existing jobs/results remain authoritative. Site
routes and scrolling are deliberately independent on each device.
Read-only capture-tab selection is available while automation runs. A newly
opened browser tab may not yet have a signed task-target identity: the interface
reports this explicitly. Release manual control, return to Task, resume and
refresh tabs before automating that tab.

View Browser uses outbound authenticated HTTPS polling even with desktop
Operations closed. Viewer/helper hold nonextractable ephemeral P-256 private
keys and derive AES-GCM keys; authenticated context binds helper, viewer,
client, direction, sequence and expiry. The relay sees only public keys,
ciphertext and control metadata. Login images/input never enter helper terminal
logging or Operations drafts. Retain the remote-endpoint logging exclusion in
future diagnostics/middleware. Only one latest image and one pending command
exist per viewer (maximum four); expired material is pruned on exchanges.
Expiry prevents retrieval immediately, but disconnected expired rows are
physically removed on the next helper/viewer exchange, not by a database TTL.
Database backups may contain ciphertext, never endpoint private keys.

Take control first uses normal operator pause/cancellation, then an atomic
helper lease. Input waits for both database job state and helper-local idle.
Automation admission/claim and manual input cannot share a lease. Manual
control is visible on both devices; release keeps the admission barrier until
the helper acknowledges idle, or the 15-second lease expires. Returning to Task
does not automatically resume automation. Viewer hide/close releases control;
disconnect expires it. Input is limited to tap, bounded scroll/text, common
keys, existing-tab selection and validated HTTPS navigation; no arbitrary JS
or CDP passthrough exists. The UI intentionally has no address-navigation field.
The optional protocol navigation guard is lexical (HTTPS, no credentials/custom
port or local/IP-literal hostname); it is not a DNS/redirect network sandbox.
Commands are consumed before delivery, so uncertain/lost inputs are never
automatically retried. Reconnect, inspect the latest image, then deliberately
retry if necessary. Captures use stable existing viewport metrics and offline
bounded JPEG scaling, not viewport/window/zoom changes.

Task preparation is still client-orchestrated: keep its initiating Operations
page open until a job is acknowledged. The current helper job then runs without
that page. Closing every viewer stops capture; it never closes the user's browser.
Remote control cannot approve browser security chrome, unlock Windows or operate
a disconnected helper. Parent acceptance must include two real signed-in clients
and the matching packaged helper after migration, without resuming the owner's
paused assessment until the owner explicitly chooses to test it.

## Course coverage and update progress

The helper stays visible by default and shows one line when work starts or ends,
the connection changes, or an update advances. `--minimize` minimizes it after
connection. Detailed diagnostics go to rotating files under
`%LOCALAPPDATA%\QuizTaker Helper\logs`. They redact credentials, signatures,
cookies and URL session queries. Course content and guidance can appear in
these files, so keep them private.

Apply `0011_helper_update_progress.sql` before deploying the progress interface.
It adds nullable `helpers.update_phase`, `update_phase_version` and
`update_phase_updated_at`; existing helpers remain compatible. A request records
Requested. New helpers persist/report Preparing, Downloading and Installing over
authenticated heartbeats; download-time heartbeats keep presence current. Only a
healthy heartbeat at or above the requested version records Reconnected and
clears that request. Failure details remain in `update_error`; informative stages
do not use that error field. Older helpers cannot report intermediate phases and
therefore remain Requested/Waiting. A long gap displays waiting, not invented
completion or an automatic process kill. Normal/manual course starts pause during
replacement; browser tabs and guided input stay intact, with session controls
still available.

Helper 1.0.44 saves the unique `Vitriol Helper` console/Windows Terminal
window immediately before starting its updater, then consumes that placement on
restart. Normal, maximized and minimized state are preserved; bounds are clamped
to the nearest available monitor work area if necessary. A restored placement
also suppresses `--minimize`. A hidden Terminal host is explicitly shown again
with the saved state. Zero-size ConPTY handles, unrelated windows and
ambiguous title matches are never moved; unavailable capture/restore is reported
and leaves the default position.

The first upgrade from 1.0.39 needs a one-time capture by the release operator,
because the old updater cannot save placement. From the new helper module,
`captureHelperWindowPlacement(helperProcessId)` is read-only;
`saveHelperWindowPlacement(helperHome, undefined, helperProcessId)` writes the
30-minute, single-use `update-window-placement.json` before that upgrade.
Use the existing helper's verified PID and compatibility home, never the
foreground window. Later upgrades save automatically.

Course coverage uses user-owned `strategies.evidence` records under the internal
`course-coverage` capability; no new coverage table or migration is needed. A
bounded topic inventory comes from observed course menus/headings, keyed by the
canonical inner-course source address without query/hash. A visible source/topic
excerpt marks Visited. Collected requires a matching excerpt actually present in
that user's learner material store. The checklist explicitly reports incomplete
or unknown inventory and never equates these observations with learned material
or verified full coverage. Internal coverage records are excluded from strategy
promotion metrics.

## Saba native assessments in helper 1.0.43

Quiz capability 6 prioritizes course Continue over activity Launch and retains
popup protection through later Proceed documents. The mobile release generalizes
placement to selected HTTPS course pages/frames and their actual descendants,
including external course players and SSO. It retains named-window reuse,
WindowProxy/opener and legitimate named iframe navigation; `_self`, `_parent`
and `_top` are not redirected. Unrelated tabs are not patched and no user
windows are moved or merged. Placement does not expand automation/follow
authorization. Native radios use ordinary associated-label or keyboard
selection with checked-state verification. Matching dropdowns expose observed
description labels and selected values through existing quiz-only click actions;
Next and submission stay blocked while a matching field is unanswered.

Current question number, stem, identity and screenshot identity take precedence
over retained guidance. A changed question drops previous control feedback and
captures a fresh viewport. Connected coordination receives unchanged-action
blockers for at most two bounded recovery exchanges per run; timeout is visible
and resumes the existing attempt, not a retake.

Visible Saba Test score/Test status feedback is recognized as an assessment
result, not authoritative course completion. Normal Close Player/Yes or observed
Exit must return to the originating course's Successful detail before a
`courseResult` is published. Only the current enrollment header establishes Successful; historical attempts are excluded. A completed current registration is never relaunched.
Offline Chrome fixtures exercise these paths; they are not a new live pass claim.

## Guided Operations and inactivity protection

The course section guides connection, tab selection, the course goal and the
current run. In-place refreshes preserve selection, input and focus. Visible
idle pages poll context every 15 seconds; active runs every 3 seconds (job
output every 2 seconds). Hidden or paused pages poll context every minute, and
failed context requests back off to 30 seconds. Read-only browser tab checks
run every 45 seconds only while no job is using the helper; a database
reservation prevents duplicate checks from multiple Operations tabs. Returning
to the page requests a fresh check. Old snapshots cannot authorise another run.

Migration 0010_operator_activity adds the per-account/per-helper activity lease.
Only actual user input renews it. At 28 minutes the page warns; after 30 minutes
without input it pauses, cancels queued work and requests cancellation of active
work. Browser tabs, credentials and learner conversation remain intact. Explicit
Resume session is required; resuming does not replay cancelled jobs. Helper
heartbeats and job admission enforce expiry even if the page is suspended or
closed. An explicitly requested browser close remains available. All open
Operations tabs share this state.

Run npm run test:operations-ui for the offline desktop/mobile browser tests,
including accelerated warning/pause/resume checks. Screenshots go into ignored
test-results/operations-ui. No LMS, provider or production credentials are used.

## Automatic job recovery

Heartbeats, Operations refreshes, job creation/polling and session ending reconcile
unfinished jobs. A claimed job has a 30-second grace period; a newer heartbeat
that no longer reports it as active recovers it as failed (or cancelled when
cancellation was requested). Claims from helpers offline for two minutes are
marked helper-offline. A healthy active job has no elapsed-runtime expiry.
Queued work is retained unless cancelled. Recovered work is never replayed;
attempt/history records and original output remain available.

CDP transport failures invalidate older connected browser snapshots and clear
their tabs, roster and detection. A delayed failure cannot invalidate a snapshot
recorded after its job was queued. Use Start browser/Reconnect browser, then
Refresh, to repopulate the current tabs. UI timestamps use an explicit British
format and Europe/London time zone on both server and client to avoid hydration
errors from different machine locales.

Operations prioritises actual active jobs over newer completed jobs. Ending a
session cancels queued work and requests cancellation of active work before
queuing browser close; genuinely active course work retains the force-close
confirmation. Recovered close jobs mark the session close_failed so it can be
retried. Late reports cannot revive a terminal job.

Local SQL regressions can run against a disposable migrated database by setting
VITRIOL_RECOVERY_TEST_DATABASE_URL to a localhost database whose name begins
with vitriol_regression, then running the web tests. Production URLs are rejected.

## Control plane

Dependency security pins live in the root package.json overrides. Keep the
Better Auth core, passkey and OAuth packages aligned with better-auth, including
their better-call and fetch peers. Neon Auth wraps a hosted service; these
client/proxy dependency updates do not require changing the hosted auth schema.
The local minimatch compatibility package delegates to patched upstream
minimatch 11 while retaining the callable CommonJS interface needed by older
ESLint plugins. Do not replace it with an unpatched minimatch version or an
audit suppression. Its regression test covers both module interfaces.

1. Create a dedicated Neon project. Enable Neon Managed Auth with email and
   password authentication, then configure the production and preview origins.
2. Copy `.env.example` to `.env.local`. Set `DATABASE_URL`,
   `DATABASE_URL_UNPOOLED`, `NEON_AUTH_BASE_URL`, `NEON_AUTH_COOKIE_SECRET`,
   `ALLOWED_EMAIL`, and `HELPER_MASTER_KEY`.
3. Apply `database/migrations/` with `npm run db:migrate`, then verify the
   schema and transactional protocol with `npm run test:db`.
4. Create a Vercel project for the repository. `vercel.json` builds
   `apps/web`. Connect the Neon integration and a private Vercel Blob store.
5. Add the server variables in Vercel. Set `NEXT_PUBLIC_SITE_URL` to
   `https://vitriol.co.uk`. Keep cookie, master-key, database, and Blob
   credentials server-only.
6. Protect previews. The legacy Express dashboard has no authentication and
   must remain local-only during parity validation.

`ALLOWED_EMAIL` is checked server-side after Neon Auth resolves a session.
Database access is made only by authenticated server routes. Postgres RLS is
enabled as a defense-in-depth, deny-by-default boundary.

## Local development

From the repository root, `npm run dev` starts `apps/web`, the same Next.js
application deployed to Vercel. `npm run dev:web` is an explicit alias. The
legacy unauthenticated Express dashboard is retained under
`npm run dev:legacy` (watch mode, port 4000) and `npm run start:legacy`
(port 3000); it is not the production site.

Pairing codes are bound to the control-plane origin that generated them. The
MSI registers the per-user `vitriol-helper://` protocol, and the Local helper
page uses it for a **Launch Vitriol Helper** button that carries the one-time
code and the correct local or production origin. The helper accepts protocol
launches only for localhost or the Vitriol production domains. The Start menu
shortcut remains available for normal launches and defaults to production.
After its first accepted heartbeat, the helper confirms that it is online and
stays visible by default. Pass `--minimize` for automatic minimization unless an
update placement was restored. `--no-minimize` (or
`QUIZTAKER_NO_AUTO_MINIMIZE=1`) disables that opt-in when diagnosing it.

## Private artifacts

Connect a private Vercel Blob store. Helpers upload through an authenticated
device route. Browser downloads use `/api/artifacts/:id/url`, which rechecks
record ownership and streams the private object without exposing storage
credentials.

## Validation and cutover

Run `npm ci`, `npm audit --audit-level=high`, `npm test`, `npm run typecheck`,
`npm run build`, and `npm run test:db`. Deploy a protected preview before
production. In the preview:

1. Sign in with the allowed email and confirm another account is rejected.
2. Pair one helper and confirm a second claim of the same code fails.
3. Run List tabs, Detect page, and one confirmed mutating job.
4. Confirm replay rejection, event idempotency, cancellation, offline recovery,
   private artifact access, and migrated history/learning parity.
5. Only remove `server.js` and `public/` after hosted parity is verified. They
   intentionally remain available for rollback today.

## Backups and restore

- Use Neon point-in-time restore and retain scheduled encrypted `pg_dump`
  exports outside the project.
- Configure Vercel Blob retention separately; database backups do not include
  Blob objects.
- After restoring, rotate `HELPER_MASTER_KEY`, revoke existing helpers, and
  pair again. A restored database must not trust old device secrets silently.
- Local JSONL remains an offline cache/export, not the hosted authority.

## Helper recovery and migration

### Linux ARM64 VM helper

Build the helper with `npm run build --workspace=@quiztaker/helper`, then stage
it with `node apps/helper/packaging/build-linux-pilot.mjs <absolute-new-directory>`.
Install the ARM64 Node 22 runtime under `runtime`, the pinned Playwright Chromium
under `browsers`, and the automation dependencies from within `automation`.
Install the candidate under `/opt/vitriol-pilot` as root-owned software. Create
the dedicated `vitriol-pilot` system user and a root-only, 32-byte random file
at `/etc/vitriol-pilot/pairing-key` for the systemd credential. Pair through
stdin with `--pair-only` under the same account, helper home and credential
configured in `vitriol-linux-pilot.service`. Start that unit after pairing.

Set the production-only `VITRIOL_VM_HELPER_ID` to the account's paired VM
helper UUID. Operations, pairing, and job admission then use that device.
Use **Operations → View Browser** to see or control the persistent VM browser.
**Open in new tab** gives the same browser a full-size viewer with Back,
Forward, Stop, Refresh and an address field. Click the
course image to route keyboard input to the VM. Mouse-wheel scrolling follows
the pointer. Press F2 to move keyboard focus back to the toolbar.
The full-size viewer requires helper 1.0.55 or later.
On the paired VM, the viewer and Operations share the browser while tasks run. Opening the full-size viewer matches
the selected VM tab to the viewer area within 360–2560 by 240–2160 CSS
pixels. Closing or reconnecting the viewer leaves the current tab at its fitted size. The viewer
supports dragging the VM scrollbar as well as scrolling with the mouse wheel.
Use **VM helper → Create connection** to copy a short-lived prompt into an
active Codex chat. The hosted exchange accepts one reply for each pending
observation, and the helper validates the reply before acting.

Reading and passive recording use the same VM browser. Normal quiz actions
require explicit task approval. The Linux package is updated through the
VM service. To recover Windows, stop only `vitriol-linux-pilot.service`,
restore the pre-cutover Vercel deployment, and start the original paired
Windows helper. For an ongoing rollback,
remove the production pin before building another Windows-enabled release.
Preserve the original helper pairing, browser profile and account history.

For a Saba certification or class, select its roster tab in Operations and
open Advanced tools. **Dry run** reads the roster. **Complete selected** or
**Complete class activities** runs the selected items sequentially and checks
each result in the portal. Assessment actions require the batch approval.
After an interruption, resolve any open attempt in the browser before using
**Resume selected items** from the original roster. Previously verified items
are skipped based on current portal status.

For compatibility, Vitriol Helper keeps mutable state under the legacy
`%LOCALAPPDATA%\QuizTaker Helper\` path. MSI upgrades and uninstall must not
delete this directory.

Import an older project data folder:

```powershell
& "Start Vitriol Helper.cmd" --import-data="C:\path\to\old-project\data"
```

To recover pairing, revoke the old helper in Settings, delete or rename
`%LOCALAPPDATA%\QuizTaker Helper\config.json`, start the helper with `--pair`,
and enter a new one-time code.

## Release procedure

Push a `vX.Y.Z` tag or run the **Windows helper release** GitHub workflow with
a version. The Windows runner verifies tests and audit status, checks the
pinned Node.js runtime against Node's published SHA-256 list, builds a per-user
Vitriol Helper WiX MSI, packages the MSI and instructions in
`vitriol-helper-windows-x64-vX.Y.Z.zip`, emits checksums and a CycloneDX SBOM,
and attaches the ZIP, the MSI, checksums, and the SBOM to a GitHub Release.
The Operations page shows **Update helper** when the paired helper is still on
protocol 1 or behind that release. Helpers from v1.0.5 download the release,
check its SHA-256, install the per-user MSI, and restart. Starting with v1.0.31,
the installed helper shows the Windows Installer progress bar during updates.
For older helpers without self-update, the same button downloads the MSI or ZIP.
Pairing data under
`%LOCALAPPDATA%\QuizTaker Helper\` is kept. Before announcing the release,
confirm the authenticated Download page shows the version and checksum, then
install, pair, heartbeat, and poll one job from a Windows 10/11 x64 session.

The v1 package is unsigned and may trigger SmartScreen or Defender warnings.
The packaging script includes dormant Authenticode hooks for a future publisher
certificate.

## Hosted parity rollout

Apply `database/migrations/0003_hosted_parity.sql` with `npm run db:migrate` before
enabling new Operations actions. The migration is additive. Do not drop the new
tables to roll back.

- Protocol 1 helpers keep the original cards: start browser, list tabs,
  certification status, certification batch, dry-run, SCORM, container, and
  learning capture.
- Protocol 2 helpers advertise supported capability versions and unlock
  detection, class batch, SlickQuiz, tab fit/inspect, CDP check, open URL, and
  browser close.
- Set `PARITY_NEW_ACTIONS=0` to stop creating plans for those new actions while
  leaving existing rows readable. Legacy cards stay available.
- Browser targets expire when the helper rotates the CDP session or the tab
  fingerprint changes. The control plane rejects a stale target instead of
  guessing a tab index. Refresh tabs and detect again.
- Open URL accepts any HTTP or HTTPS address only after confirmation. Vitriol
  does not fetch the address. Stored recent URLs drop userinfo, fragments, and
  query keys that look like tokens, secrets, passwords, codes, sessions, or
  credentials. Use Forget to hide a recent URL.
- End Session moves `open → ending → ended`. If the browser close cannot be
  queued, the row stays `close_failed` and can be retried with a new
  idempotency key. A running course-state job blocks browser close unless the
  caller explicitly sets `forceClose`.
- Postgres is the authority for strategy evidence. Helpers upload observations
  and replace their local `strategies.json` from `GET /api/helper/strategies`.
  They do not merge counters back into Postgres.
- Import existing local history with `npm run import:legacy -- --dry`, then run
  it again with `IMPORT_USER_ID` set to the signed-in profile id. Repeating the
  import does not duplicate rows.
- `server.js` and `public/` stay in service until a protected preview and
  production both pass the parity checklist and cutover is explicitly approved.

## Privacy boundary

- Chrome, CDP, SSO cookies, and the persistent Chrome profile stay local.
- The helper exposes no inbound listener and polls over outbound HTTPS.
- The control plane stores confirmed plans, job metadata, normalized
  history/learning records, and explicitly uploaded private artifacts.
- Device secrets are derived from a server-only master key and protected with
  current-user Windows DPAPI.

## Welcome screen and opening the Windows helper

Helper 1.0.25 fixes a screenshot-logging freeze and labels unambiguous Canon
instruction-panel hotspots. Install this helper release to receive both local
fixes; the website release alone cannot update the installed executor.

Helper 1.0.24 supports `vitriol-helper://open` to the existing per-user Windows
protocol registration. Opening uses the saved pairing for the production origin;
it does not create a code or replace credentials. Explicit trusted local origins
remain supported. Website launches keep the terminal visible. The existing
single-instance mutex prevents duplicate helpers. Both the bare link and the
trailing slash added by Chrome during Windows protocol dispatch are accepted.

The welcome page remembers an observed connection and uses account pairing as
evidence of prior setup, not proof of installation on the current PC. Browsers
cannot enumerate this MSI-installed Win32 app while it is stopped. Unknown or
missing installations always have install, Start-menu, pairing and retry paths;
no blur/focus heuristic is treated as a successful launch. After twelve seconds
without a heartbeat, recovery help opens. Only a fresh server connection advances
to course setup. Known older helpers need a one-time 1.0.24 installer update to
support the Open button; they can still be started through the Start menu.

Desktop/mobile fixture checks cover first-time, old-version, disconnected,
opening, timeout/recovery and automatic connection. Focused helper tests verify
trusted targets, malformed links, saved pairing preservation and visible launches.

## Future LLM insertion point

An LLM may propose a `PlanProposal` only. It cannot create signed jobs or call
helper endpoints. Every proposal still passes capability authorization,
explicit confirmation, immutable signing, local whitelist validation, and
post-run verification.

### Guided course workflow helper compatibility

Release/install Vitriol Helper 1.0.15 with quiz-learn capability 3 alongside the
control plane. Earlier helpers cannot claim the expanded course-reading/quiz
jobs. Work independently uses the stated goal to choose the reading or assessment
plan and asks for a choice when submission is ambiguous. Assessment plans are
signed per run and permit observed quiz submission. Preserve the existing job
signature and authentication setup.
No database migration is required for this workflow: course excerpts reuse the
owner/helper/browser-session learner memory. Production build, dependency audit
and release checks remain required before deployment.

## Direct Operations actions in 1.0.44

Clicking an Advanced action now confirms and queues its plan without a second
modal. The server still checks ownership, target, expiry and job signatures; a
rejected confirmation never queues a job. Revoke helper also acts on its button
click without a browser confirmation. Desktop/mobile fixtures cover both paths.

## Helper 1.0.45: Storyline finalization and reliable progress

The learner recognizes terminal Storyline lessons within a Saba remote frameset,
commits existing completion without setting status or scores, activates observed
normal exits, and verifies the exact course on the expected return page. Technical
activity filenames are separate from course titles. Animation-only navigation
changes can reuse a stable target, while changed questions and selections still
invalidate decisions. Browser status says Working during active learner work
when the separate connection check is deferred. Container actions use the exact
observed title and identity and return structured failure for incomplete results.

## Helper 1.0.46: Canon authored material and current-page recovery

Install helper 1.0.46 alongside the control plane for these executor changes.
Normal reading can collect the observed Canon Brightwave publication's authored
lesson XML and recursively referenced dialogues. Requests stay on the selected
HTTPS publication root, use the browser's existing same-origin authentication
and reject redirects. Limits are 200 requests, 160 XML pages, depth 6, 8 MiB total,
512 KiB per response and 45 seconds; retained text is also bounded. Source-labelled
excerpts use the existing owner/helper/browser-session conversation memory, not a
direct database import. Missing, image-only, excluded assessment and bounded-out
sources remain explicit gaps, not claims of full coverage or course completion.
Short pages share source-labelled text groups, so the 32-group retention limit
does not stop collection at the first 32 pages of a longer lesson.

The model can set up to eight observed same-page answers in one `answer-group`.
The core parser and helper executor require the current page identity, preflight
every target, set rather than toggle selections and verify the final DOM.
Navigation, submission, stale questions and changed options cannot join a group.
Single answers remain supported; no new capability-version gate is necessary
because older snapshots do not expose the required answer-page identity.

Quick-scrape and learner viewport captures use a no-clip native CDP capture,
resized offline to CSS pixels. They never change Chrome zoom or device metrics;
quick-scrape's existing sensitive-field masking and before/after gates remain.
An isolated headed Chrome fixture checks actual 80% zoom with 5 fps recording
and repeated captures. This is regression evidence, not a live flicker/pass claim.

Brightwave topic Start controls are topic-labelled and graphical hotspots must
be visible and hit-tested. Only publication-scoped graphical SIMS example-login
controls without credential forms are treated as simulations. Real sign-in stays
user-only. New or reused named course windows must belong to the exact opener;
unchanged, unrelated and external pages are not followed.

Interrupted runs discard stale questions and offer explicit current-page resume,
without replaying old guidance or restarting an assessment. Completed-task starts
invalidate older context responses and preserve the new goal and selected tab.
Assessment permission is clause-scoped; read-only and no-submit restrictions
remain binding. Those reliability-only changes need no schema migration; mobile
Operations requires `0013` as described above. Parent-owned
release gates and real Windows installation/heartbeat validation still apply.
