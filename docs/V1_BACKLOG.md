# FleetFalcon V1 implementation backlog

## Execution checkpoint

- Audit date: 2026-11-24. Baseline: `e02a882`, branch `f/setup-environment`.
- Phase 1 complete: blueprint sections 1–22 and Appendix A reviewed against the
  repository's routes, domain services, migrations, test coverage and
  [hosted automation contract](../e2e/AUTOMATION.md).
- F01 and F02 verified on 2026-12-01 at
  `0aafb2063c12be9caf020a5286d9dceb7bc0c44b` on `f/setup-environment`.
  [Hosted E2E](https://github.com/thegreatsloth47/fleet-manager/actions/runs/46779311012)
  and [same-commit CI](https://github.com/thegreatsloth47/fleet-manager/actions/runs/46779311358)
  passed. See the progress log for scope and evidence.
- F03 hosted verification passed on `f/setup-environment` at
  `63a60a429f4cb83975b500f0df8f04cbdbfad75f`.
  [Hosted E2E](https://github.com/thegreatsloth47/fleet-manager/actions/runs/47001092427)
  and [same-commit CI](https://github.com/thegreatsloth47/fleet-manager/actions/runs/47000589479)
  passed. Isolated fixture cleanup and audit DELETE grant revocation are verified.
- F04 Stage 1 is verified on isolated `fleetfalcon-e2e` at `2452589`.
  [Hosted E2E](https://github.com/thegreatsloth47/fleet-manager/actions/runs/47231194010)
  and [same-commit CI](https://github.com/thegreatsloth47/fleet-manager/actions/runs/47029310294)
  passed. Temporary fixture grants were revoked and cleanup was verified.
- F04.2A is verified on isolated `fleetfalcon-e2e` at `79c06e9`.
  [Hosted E2E](https://github.com/thegreatsloth47/fleet-manager/actions/runs/47240875180)
  and [same-commit CI](https://github.com/thegreatsloth47/fleet-manager/actions/runs/47241969423)
  passed. The final invitation browser coverage also passed at `ad6d614`.
  [Hosted invitation E2E](https://github.com/thegreatsloth47/fleet-manager/actions/runs/47245893542)
  and [same-commit CI](https://github.com/thegreatsloth47/fleet-manager/actions/runs/47245804237)
  verified the remaining invitation workflows. Live email delivery and later
  F04 stages require separate approval.

- F04.2B operator management is implemented at `bb8c27f`.
  [Same-commit CI](https://github.com/thegreatsloth47/fleet-manager/actions/runs/48198211956)
  passed. Isolated hosted validation is pending database access.

## How to continue without reconstructing the conversation

1. Work on **one bounded, meaningful milestone per session**, then stop for owner
   review. Read this checkpoint and AGENTS.md, inspect Git status, and read only
   relevant blueprint sections/source files. Do not repeat the full audit.
2. Use targeted tests during implementation and broader validation at milestone
   completion. Record decisions and validation evidence.
3. Use the existing hosted E2E automation when appropriate; inspect AUTOMATION.md
   and ignored runner state before starting. It requires a clean committed tree
   and the explicitly confirmed isolated project. Preserve completed evidence;
   never reset a stopped repair's budgets (three attempts/eight hosted runs).
   F01/F02 may share a hosted regression run, but neither is marked verified
   until that run and same-commit CI pass.
4. Commit validated work on the development branch. Preserve organization
   isolation, RLS, authentication and security controls; never weaken tests.
   Stop for unresolved failures, significant architecture, migrations requiring
   approval or security-sensitive changes. Do not merge or deploy to production,
   introduce paid services, or modify repair automation without demonstrated need.
5. Persist completed/unfinished work, evidence and the next dependency-ordered
   milestone here. Avoid repeated analysis/testing and additional agents. Stop
   after the milestone for owner review rather than starting the next feature.

## Audit: implemented scope versus the complete V1

“Complete” below means the named existing slice, not production readiness or
completion of an entire broader module. “Missing” means no implementation was
found in the inspected repository; external provider/account setup is not inferred.

| Requirement / blueprint | State at audit | Evidence and remaining gap |
| --- | --- | --- |
| Single responsive product, modular backend (§2–3,12,16) | Partial | Next.js App Router, `src/modules`, typed Supabase adapters and REST handlers exist. Preserve this root app; do not introduce the recommended monorepo. Only 15 lines of global CSS; no mobile browser coverage or native shell. |
| Public discovery and signup entry (§2,18.1) | Partial | `src/app/page.tsx` is a heading and links, with one smoke test. No product explanation, search description, comparison/lead-capture journey or approved contact details. F01 covers the introduction and account handoff, not the full acquisition program. |
| Email/password identity and account (§13,18.2) | Complete existing slice | `modules/auth`, `app/auth`, `app/account`, proxy and Supabase SSR; confirmation, sign-in/out, cookies and unsafe confirmation types have unit/browser tests. Password recovery, invitations, account closure and operational email delivery remain incomplete. |
| Organization creation and isolation (§6,13,18.2) | Complete existing slice | Atomic `create_organization`, stable slugs, active-membership reads, server scoping, RLS and composite ownership constraints. `tenant_isolation`, `organization_creation`, API tests and `access.spec.ts` cover foreign tenants and revocation. No organization settings, timezone editor or lifecycle UI. |
| Membership management and operators (§6.2,8,13) | Partial / missing | Owner/admin/read-only/driver roles exist; there is no invite/member administration or operator/assignment model. Drivers intentionally cannot access current asset management. Enabling driver access is a security change, not a UI fix. |
| Vehicle create/edit/archive (§6,18.2) | Complete vehicle slice | `modules/assets`, vehicle routes, atomic RPCs; optional fields, normalized VIN uniqueness, historical VIN reservation and archive read-only behavior tested at domain/API/SQL/browser layers. Equipment and trailers are not implemented asset types. |
| Meter integrity (§6.1,6.4,18.3) | Complete odometer slice; broader module partial | Miles/kilometers, baseline, exact tenths, backdating, corrections, void/restoration and multiple physical replacements preserve logical mileage. `meters.test.sql`, meter unit/service/UI tests and `mileage.spec.ts`. No engine hours or multi-meter UI. |
| Maintenance schedules and due state (§9,18.3–4) | Complete online slice | Distance/calendar/combined rules, organization-local date, deterministic urgency, templates, explicit propagation, protected customization, pauses and archive exclusions. Maintenance domain/SQL/browser tests cover thresholds, leap dates and conflicts. No reminders or organization feature gating. |
| Completed service and recalculation (§9,18.10) | Complete online slice | `modules/service-history`, records/revisions/schedule effects; selected schedules advance atomically, revisions/void preserve evidence, conflicting backdated effects are rejected. Unit/API/SQL/browser coverage. Optional creation of a meter reading from service is not provided. |
| Needs-attention dashboard (§8,18.4) | Partial | Maintenance urgency and setup warnings exist, using authorized services. No issues, assigned-driver home, or module-based navigation. Empty/error and read-only behavior have tests. |
| Expenses and vendors (§6–7,14–15) | Partial | Service cost in integer cents and explicit USD currency, provider free text. No separate expenses, vendor records, receipts or operational reports/exports. |
| Feature configuration (§7) | Missing | No feature_config table, settings flow, module dependency contract, disabled-route/job checks or entitlements separation. Template enabled/paused flags are not organization feature configuration. |
| Issues and problem resolution (§7–8,18.4,18.6) | Missing | No issue schema, commands, UI, resolution history or notification hooks. |
| Private documents and attachments (§4.6,10,13,18.6) | Missing | No storage policies, upload/finalization flow, document links, retention policy, compression or recovery tests. |
| Temporary-offline field submissions (§4,8,18.7) | Partial foundation only | Mileage/service commands use idempotency IDs and SQL replay checks. Form retry IDs live only in React refs: there is no durable outbox, restart recovery, attachment queue, backoff, local schema migration or session-expiry recovery. Current save messages must not imply offline durability. |
| Driver quick actions (§8,18.6) | Missing | No assigned-asset dashboard or authorized driver write flow. Depends on operator/assignment permissions and durable capture. |
| Packaged mobile apps (§2–4,18.5) | Missing | No native project, secure token storage, SQLite adapter, camera integration, deep links or device release validation. Responsive web alone does not complete this requirement. |
| QR entry (§5,13,18.8) | Missing | No opaque token issuance/revocation, low-privilege public intake, rate limiting or native/web link routing. |
| Notifications and background jobs (§11,18.11) | Missing | Auth confirmation is not maintenance notification delivery. No event outbox, scheduler/worker, recipient preferences, device tokens, retry/dead-letter state or operational alerts. |
| AI extraction and confirmation (§10,18.9) | Missing | No provider adapter, ingestion jobs, proposals/confidence, provenance or confirmation commands. Existing ChatGPT-authenticated development tooling is not a product AI backend. |
| Audit/provenance (§15) | Partial | Meter, maintenance and service revisions preserve actors/effects; no cross-module activity timeline or general submission provenance. |
| Tenant export/deletion/retention (§15.1) | Missing | Archiving vehicles preserves history but is not tenant lifecycle management. No approved retention/deletion policy, document export or backup-expiry procedure. |
| Onboarding, accessibility, recovery and support (§18.12) | Partial | Semantic forms and explicit statuses exist; minimal visual layout, no shared loading/error boundaries or support escalation route. F02 improves current online workflows only. |
| Reliability and development automation (§16–17) | Partial, strong existing checks | Strict TS, lint, Vitest, seven SQL test files, hosted browser suite and bounded repair runner exist. No enforced module-import boundary rules, native/network-loss coverage, operational monitoring, backup restore drill or privacy-approved analytics. Optional delivered-email E2E is skipped. |
| Launch and billing (§7,15,18,21) | Missing | No release checklist evidence, approved support/legal content, billing contract or entitlements integration. No production readiness inferred from CI. |

### Blueprint §18 acceptance summary

Existing online implementations cover **2, 3 and 10** for the owner/admin vehicle
scope. Items **1, 4, 5, 6, 7 and 12** are partial (including existing foundations);
**8, 9 and 11** are missing. Item 5 still requires actual iOS/Android packaging.
Item 6 is not satisfied by admin mileage entry: driver permissions, problems and
photos are absent. No aggregate percentage is assigned to unequal requirements.

## Dependency-ordered feature backlog

Rows are user-visible outcomes, not isolated coding tickets. The existing online
core described above is an implicit dependency. Approval IDs are defined below.

| ID | End-to-end outcome / definition of done | Dependencies | Gate / status |
| --- | --- | --- | --- |
| F01 | Visitor understands current FleetFalcon capabilities, follows a clear signup/sign-in action and reaches the existing account flow. Responsive public page, truthful copy, descriptive metadata, keyboard navigation and browser tests. No new lead database or unshipped promises. | Existing auth flow | Verified 2026-12-01 |
| F02 | Owner/admin completes organization → vehicle → mileage → service → dashboard on a narrow screen, with readable forms/history, usable controls and visible keyboard focus; read-only users retain their existing view. Reuse existing authorized backend and SQL; add a real mobile journey and responsive checks. | F01; existing core | Verified 2026-12-01 |
| F03 | Owner configures enabled capabilities; disabled modules disappear from workflows/navigation and reject module-specific commands/jobs while retaining historical data under the approved access policy. | Existing core | Verified 2026-12-02 |
| F04 | Owner invites a coworker, assigns an organization role, links a historical operator and vehicle assignment, and can revoke access without deleting history. | F03 | Stage 1 and F04.2A hosted-verified; F04.2B implemented and CI-verified, hosted pending |
| F05 | Manager configures organization name/timezone and a member recovers account access safely; local-date scheduling remains correct and protected. | F04 | Blocked D02/D03; schema + auth |
| F06 | Driver reports a problem on an assigned asset; manager triages/resolves it and sees open issues in Needs attention with full history. | F03,F04 | Blocked D04; schema + permissions |
| F07 | Authorized user attaches a receipt/photo to an asset or service, sees upload/failure state, and retrieves the preserved private original. | F03,F04 | Blocked D05; storage/schema/security |
| F08 | Driver captures mileage/problem/photo during temporary loss of connectivity, closes/reopens the app, then syncs exactly once or sees a recoverable rejection. | F04,F06,F07 | Blocked D06; durable storage/command/security contract |
| F09 | Operator opens assigned vehicles and completes a few authorized quick actions with visible sync state, including users who also manage the fleet. | F04,F08 | Blocked D02/D06; security and interaction contract |
| F10 | Same workflows install on iOS/Android with secure sessions, durable queue, camera and lifecycle recovery tested on devices. | F08,F09 | Blocked D07; native architecture/distribution |
| F11 | Scanning a revocable asset QR opens the appropriate app or low-privilege web submission and safely reconciles offline input. | F08,F10 | Blocked D08; security/schema/rate limits |
| F12 | Configured recipients receive maintenance/issue email or push once; preferences, disabled features, revocation, retry and dead letters are respected. | F03,F04,F06,F10 | Blocked D09; jobs/providers/schema |
| F13 | User reviews extracted receipt fields with original source and provenance, corrects them, and confirms through normal validated service/expense commands. | F07,F12 (job infrastructure) | Blocked D10; AI provider/cost/schema |
| F14 | Manager records and reviews categorized service expenses/vendors and exports approved operational records without exposing another tenant. | F07,F13 | Blocked D11; schema/export permissions |
| F15 | Manager maintains approved non-vehicle assets or engine-hour meters with the same auditable maintenance/service cycle. | F03; existing meters/service | Blocked D12; domain/schema decisions |
| F16 | Owner exports tenant data/documents and requests account closure with an explicit retention, audit and backup lifecycle. | F04,F07,F14 | Blocked D11; destructive/security/policy |
| F17 | Customer can obtain help and recover from failures; operators can observe failed jobs, restore backups and validate the full release on devices. | F01–F16 | Blocked D13; operational ownership/provider/privacy decisions |
| F18 | Before paid launch, approved billing updates entitlements without hard-coded pricing tiers in domain logic. | F03,F16,F17 | Blocked D14; product/pricing/provider approval |

## Owner decisions

D01 was approved for implementation on 2026-12-01. The remaining contracts
and their migration plans require owner approval before implementation.
Tenant-owned data remains organization scoped with explicit server checks and RLS.

- **D01 — capability settings (approved and implemented).** Mileage, maintenance,
  and service are optional and enabled by default. Assets and identity are
  mandatory. Maintenance requires mileage. Service works independently unless it
  changes mileage or applies or reverses a maintenance effect. Owners and admins
  save batches with a configuration version. Effective changes append audit
  events. Disabled features preserve authorized history and reject mutations.
  The configuration stays separate from billing entitlements.
- **D02 — people and driver access.** Stage 1 approval covers owner-controlled
  membership changes, scoped invitations, optional operator links, audited
  assignments, and atomic vehicle archival. Existing driver restrictions remain
  in place until F09. Platform staff access remains deferred to D15.
- **D03 — organization/account recovery.** Approve timezone-edit effects on due
  dates, mutable settings, confirmation/reset flows and email-delivery ownership.
  Do not reuse the existing signup-only token handler for recovery implicitly.
- **D04 — issues.** Approve statuses (proposed open/in progress/resolved), severity,
  reporter/assignee permissions, reopen/resolve history and command idempotency.
- **D05 — private documents.** Approve object-storage bucket/policies, allowed
  formats, upload/finalize protocol, malware handling, source retention and
  signed-link lifetime. No public bucket or browser admin key.
- **D06 — offline contract.** Approve IndexedDB for web and SQLite for native,
  versioned outbox commands, payload/attachment size and queue limits, retention,
  compression, retry/backoff and recovery on revocation/sign-out. Choose explicit
  numeric limits before code; never silently discard queued work.
- **D07 — native packaging.** Approve a thin wrapper (blueprint suggests Capacitor),
  build/distribution identities, secure storage and device test ownership. Preserve
  shared Next.js UI; do not restructure into a monorepo or incur store/service fees
  without separate approval.
- **D08 — QR security.** Approve token scope/lifetime/revocation, public intake
  authorization and rate-limit/abuse storage. QR must not grant fleet read access.
- **D09 — jobs and notifications.** Approve an idempotent Postgres-backed job/event
  contract and executor within existing hosting, email/push providers, quotas,
  recipient defaults and secret ownership. No paid service or scheduler is assumed.
- **D10 — AI.** Select an approved no-new-paid-service inference option or explicitly
  defer shipping AI. Define supported documents, confidence/review rules and source
  handling. ChatGPT subscription repair access does not authorize product API use.
- **D11 — financial/lifecycle data.** Approve expense/vendor fields, currency scope,
  export permissions/formats and deletion/retention policy, including backups and
  audit history. No destructive lifecycle automation before that decision.
- **D12 — additional assets/meters.** Confirm V1 exposure of equipment/trailers and
  engine hours, units, multiple-meter targeting and migration/backfill behavior.
  Component management itself remains outside V1.
- **D13 — launch operations.** Supply support destination/owner, privacy/legal text,
  observability and backup/restore responsibility, and permitted analytics. Plan
  production release separately; successful tests never authorize deployment.
- **D14 — paid launch.** Confirm pricing/entitlements and billing-provider policy
  only when ready. Do not encode plan names in feature domains.

## Explicitly outside this implementation program

Blueprint §19 defers GPS/telematics, routing/dispatch, ELD/HOS, full work orders,
inventory, fuel, accounting integrations, OEM feeds, advanced inspections/analytics,
custom role builders/SSO, hierarchy, public APIs, duplicate native product UIs,
generic offline editing, indefinite offline operation, component management and
SMS. Do not invent those as extra autonomous work. Billing remains a pre-paid-launch
approval gate, not permission to add paid dependencies now.

## Validation and progress log

- 2026-11-24: audited clean `e02a882`; 377 unit/application and 12 repair tests
  passed. Existing CI has separate validation and database tenant-isolation jobs.
  Existing hosted suite has desktop browser coverage and an optional skipped
  delivered-email test; mobile viewport coverage will be added in F02.
- Prior bounded repair execution is `done` at `bfc829e` with 2/3 attempts and 5/8
  runs consumed. Preserve/archive it intact before new feature verification.

- F01: implemented public introduction, shipped-capability copy, metadata and account handoff. 378 application tests, formatting, lint, type checking and build passed. Added responsive public browser test; full hosted verification pending F02.

### Preservation checkpoint — 2026-11-24

- Owner superseded open-ended development with one milestone per session. No
  feature implementation or validation was continued during this checkpoint.
- Committed: `10735c1` contains the completed audit and dependency-ordered backlog;
  `2fb5267` contains F01 public introduction, metadata, account-entry links and
  unit/browser coverage. The existing `7823bd7` checkpoint subsequently committed
  the backlog and these unfinished F02 files:
  - `src/app/globals.css`: responsive forms, touch targets and focus styling.
  - `src/app/layout.tsx`: skip-to-content link and focus target.
  - `e2e/presentation.spec.ts`: mobile owner maintenance/service journey,
    read-only authorization assertions and keyboard skip-link coverage.
- Previous session observed formatting, lint, type checking, 378 application tests
  and 12 repair tests passing. Build compiled and passed type checks, but final
  build completion was not captured; the old execution session is no longer
  available. A later CSS selector adjustment is not covered by those results.
  F02 still needs a complete validation run.
- Still unfinished: review/format the final diff, local visual/browser checks,
  completion validation, hosted F01/F02 regression and same-commit CI, followed by
  a validated F02 commit. No new hosted execution was started in this checkpoint.
- The preparation session records the existing Git state and adds the resume
  prompt. The worktree was clean at inspection.
- Next milestone is F02 completion/verification only; stop afterward for review.
  It reuses existing backend/security and needs no new architectural decision
  within that scope. F03 remains gated by D01: capability keys/dependencies,
  defaults/backfill, disabled-feature history policy and migration approval.
  Later D02–D14 remain unapproved and need not be decided for F02.

### F01 and F02 validation — 2026-12-01

- Kept the responsive styling and skip link from `7823bd7`. Commit `0aafb20`
  checks account-page overflow, mobile primary save control height and visible
  keyboard skip navigation in addition to the saved workflow assertions.
- Two targeted local Chrome tests passed for the phone/desktop account handoff
  and keyboard skip link. Final local formatting, lint, type checking, 378
  application tests, 12 repair tests, and production build passed via the runner.
- [Hosted E2E 46779311012](https://github.com/thegreatsloth47/fleet-manager/actions/runs/46779311012)
  passed 16 tests with one optional delivered-email test skipped. At 320 px,
  the owner completed vehicle setup, mileage, maintenance and service, and
  confirmed the next-due value and dashboard update. The read-only member saw
  service history and received HTTP 403 on a write. All 15 fixture manifests
  report completed cleanup. One of eight hosted runs and zero of three repair
  attempts were consumed for this execution.
- [Same-commit CI 46779311358](https://github.com/thegreatsloth47/fleet-manager/actions/runs/46779311358)
  passed, including database tenant isolation. Current evidence is in the
  ignored automation directory. The earlier completed repair execution was
  preserved intact under `.e2e-runs/automation-validated-44655972236/`.
- F02 is complete. The next milestone is F03 after owner approval of the D01
  capability contract and migration plan.

### F03 capability settings — 2026-12-01

- `51ffd8b` adds organization settings, versioned batch writes, append-only
  history, RPC enforcement, and read-only historical UI. `6483206` corrects
  the concurrency test connection to use the disposable CI database's
  password-authenticated interface. It changes no application code.
- Local formatting, lint, type checking, 398 application tests, 12 repair tests,
  and the production build passed. Docker and Podman are unavailable locally.
  [CI 46784546328](https://github.com/thegreatsloth47/fleet-manager/actions/runs/46784546328)
  applied the migrations and passed 621 SQL assertions across nine files.
  Both lock orderings passed using separate authenticated database sessions.
- Hosted runner metadata preflight passed for isolated project
  `wbiefcpcamynmduexvjk`. The [hosted migration process](../README.md#maintenance-migration-and-verification)
  requires separate owner review and application of
  `20261201000000_organization_capabilities.sql` and
  `20261201010000_tighten_organization_service_grants.sql` to that project. Hosted browser
  verification is pending and has used no run or repair budget. Once the isolated
  schema is ready, archive the completed F02 runner evidence intact and run the
  existing guarded workflow on the development branch. The active checkout
  remains linked to Development. Keep that project out of hosted verification.
- Hosted browser coverage exercises defaults, unchanged saves, rejected batches
  and read-only access. SQL tests exercise effective toggles and their audit
  events. Audit history prevents tenant deletion until privileged retention
  review. Application roles cannot delete events under the versioned schema.
  The [isolated fixture cleanup procedure](../e2e/AUTOMATION.md#cleanup-for-fixtures-with-capability-audit-events)
  documents a temporary, isolated-project grant for effective settings tests.
  Default settings for fixtures are removed with their organization.
- Next milestone after F03 hosted sign-off is F04. D02 remains unapproved.

- F03 remediation `b37ca89` preserves the original migration applied by CI
  and revokes the unused organization-column UPDATE grants in a forward migration.
  SQL tests verify effective helper permissions, fixture and Auth cleanup,
  production-default audit retention, and both revocation lock orderings.
  [Remediation CI](https://github.com/thegreatsloth47/fleet-manager/actions/runs/46787525089)
  passed 659 SQL assertions. Local validation passed 401 application and 12 repair
  tests, formatting, lint, type checking, and build.
- The isolated hosted ledger and schema showed F03 was absent. Development's
  migration status could not be verified because the read-only CLI connection
  timed out. No hosted migration or E2E run was performed during this review.

### F03 hosted preflight stop

- The temporary migration checkout linked explicitly to isolated project
  `wbiefcpcamynmduexvjk`. The nine earlier versions matched the hosted ledger.
  The dry run listed exactly `20261201000000_organization_capabilities.sql` followed
  by `20261201010000_tighten_organization_service_grants.sql`, with no seeds or role
  files. The isolated schema had six organizations for backfill and no capability
  event table. The CLI connected as the schema owner with CREATE permission.
- The runner metadata check passed, and
  [CI 46788692835](https://github.com/thegreatsloth47/fleet-manager/actions/runs/46788692835)
  passed on the inspected commit `f5a77ff`. The GitHub environment reported
  `custom_branch_policies: true` and `protected_branches: false`, but two reads of
  its deployment branch rules returned zero entries. Prior successful runs do
  not establish current permission for `f/setup-environment`.
- Resume when the repository owner verifies the exact `f/setup-environment`
  branch is allowed in the `fleetfalcon-e2e` environment. No hosted migration,
  fixture write, grant, or workflow dispatch occurred. All eight hosted runs and
  three repair attempts remain available for F03. The completed F02 execution
  remains intact.
- The existing browser settings test only makes unchanged or rejected edits.
  Hosted audit cleanup evidence requires an effective change by a verified
  fixture actor, with the temporary audit DELETE grant confined to this isolated
  project and revoked after cleanup.

### F03 hosted verification — 2026-12-02

- Verified the exact `f/setup-environment` GitHub branch rule and isolated
  `fleetfalcon-e2e` project `wbiefcpcamynmduexvjk`. The ledger contained all 11
  expected migrations, including `20261201000000` and `20261201010000`.
  The six baseline organizations had 18 enabled defaults at version zero.
  RLS and private helper restrictions were confirmed.
- [Initial run](https://github.com/thegreatsloth47/fleet-manager/actions/runs/46795305961)
  and [unchanged retry](https://github.com/thegreatsloth47/fleet-manager/actions/runs/46796868005)
  at `cb0d2d1` saved the setting but timed out reading the original response
  body in Playwright. The test-only fix `63a60a4` preserves the HTTP status and
  persisted checkbox checks and reads the committed version through a fresh
  no-op request after reload. The interrupted repair state and both prior
  artifacts remain intact.
- [Correlated retest 47001092427](https://github.com/thegreatsloth47/fleet-manager/actions/runs/47001092427)
  passed 17 browser tests with one optional delivered-email skip.
  [CI 47000589479](https://github.com/thegreatsloth47/fleet-manager/actions/runs/47000589479)
  passed application validation and database tenant isolation on the same commit.
- All 48 manifests across the three F03 runs reported cleanup, including one
  version-one audit event per run. Isolated SQL found zero survivors among the
  48 fixture organization IDs and 90 Auth user IDs, and zero matching capability
  settings or audit events. The temporary grant was revoked after teardown.
  Effective audit DELETE is denied to `service_role`, `authenticated`, and `anon`.
- F03 used three of eight hosted runs and zero of three source repair attempts.
  F04 remains gated on D02 approval.


### F04 Stage 1 review checkpoint

- The forward migration `20261202000000_people_and_assignments.sql` adds versioned
  membership commands, digest-only seven-day invitations, tenant-scoped operator
  links, nonoverlapping assignment periods, and assignment events. Revocation
  clears operator links. Archival closes open assignments and records the
  actor in the same transaction. Historical dates are independent of operational
  opening and closure.
- Runtime `service_role` membership writes and direct vehicle updates are
  revoked. The existing suite's temporary isolated membership grant is
  documented in [AUTOMATION.md](../e2e/AUTOMATION.md#membership-fixtures-after-the-f04-stage-1-migration).
  The F03 fixture regression models the grant in a rolled-back SQL transaction.
  Hosted fixtures that write F04 records will need exact-ID inventories before
  they are introduced.
- Local validation passed formatting, lint, type checking, 401 application tests,
  and 12 repair tests. A disposable PostgreSQL 17 instance with a minimal Auth
  fixture applied all migrations and passed 736 SQL assertions, including 77
  new feature and concurrency assertions. The full Supabase CI database job
  remains pending.
- Next step is Stage 1 review and the normal Supabase CI database job before
  applying the migration to any hosted environment. Stage 1 adds no email
  sending or UI. The Resend deliverability and security review remains a gate
  for enabling delivery.

- Principal review follow-up
  `20261202010000_operator_identity_and_archive_audit.sql` keeps the original
  version intact. One hosted ledger and schema check showed F04 absent. The
  other hosted check timed out, so the correction is a forward migration.
  Vehicle archival records `Vehicle archived` with the existing actor and
  timestamps. Operator identity changes record reason and before/after values.
  Retired operators keep their history and cannot be relinked or reassigned.
  Retire only after closing their active assignments. The migration preserves
  any earlier append-only archive events that lack a reason.
- The remediation tests cover expired invite rotation and cancellation, changed
  and unconfirmed Auth email, audited unlink and retirement, the existing
  disposable fixture membership upsert, and retirement-versus-assignment locking.
  Local PostgreSQL 17 passed all 761 SQL assertions. Formatting, lint, type
  checking, 401 application tests, and 12 repair tests passed. Owner review and
  separate hosted migration approval remain pending.

### F04 Stage 1 hosted validation — 2026-12-03

- Verified the exact `f/setup-environment` GitHub environment rule and
  isolated Supabase ref `wbiefcpcamynmduexvjk`. The 11 prior migrations
  matched the ledger. Dry run and application both listed only
  `20261202000000_people_and_assignments.sql` followed by
  `20261202010000_operator_identity_and_archive_audit.sql`. The isolated
  ledger now contains 13 versions.
- Verified RLS on all five F04 tables, the validated assignment overlap
  constraint, restricted invitation digest reads, private helper ACLs and
  authenticated RPC grants. The `assignment_archive_reason` constraint is
  validated, with zero historical violations. Six baseline organizations
  and their 18 capability settings remained present after migration.
- Rolled-back SQL on the isolated project verified last-owner protection,
  confirmed-email redemption, rejection of wrong, unconfirmed, superseded,
  and consumed credentials, revocation-driven unlink history, operator
  retirement, and atomic vehicle archival with actor, reason, and timestamps.
- [Same-commit CI](https://github.com/thegreatsloth47/fleet-manager/actions/runs/47029310294)
  passed both jobs, including 761 SQL assertions.
  [Correlated hosted run](https://github.com/thegreatsloth47/fleet-manager/actions/runs/47231194010)
  on `2452589` passed 17 browser tests, with one optional delivered-email
  test skipped. One hosted run was used and zero repairs were attempted.
  Prior repair state and private artifacts are intact.
- All 16 manifests reported teardown. Exact-ID SQL confirmed zero survivors
  for the 16 fixture organizations and 30 Auth users, their memberships,
  capability defaults, and the fixture audit event. No invitations, operators,
  assignments, or F04 audit rows remained after rollback. Both temporary
  grants were revoked after teardown. Effective membership writes, capability
  audit DELETE, and direct vehicle UPDATE are denied to `service_role`,
  `authenticated`, and `anon`.
- Isolated Stage 1 validation is complete. Stage 2 and live Resend delivery
  remain outside this approval.

### F04.2A member management and invitations

- Organization managers open `/:organizationSlug/members` from their
  organization list. Owners update roles, revoke, and explicitly reactivate
  memberships through the versioned Stage 1 RPC. The UI requires a refresh
  after a conflict, and the RPC protects the last active owner. Admins can
  read the directory and manage driver and read-only invitations. Drivers
  and read-only members keep their existing access.
- `POST /api/organizations/:organizationId/people` issues, rotates and
  cancels invitations with the existing RPCs. The directory shows pending,
  expired, cancelled and accepted states. `/invitations/accept` signs
  recipients in or up on the same page, then submits to the same-origin
  `POST /api/invitations/accept`. The RPC checks the current confirmed email.
  Signup confirmation retains its existing destination. After confirming,
  recipients reopen the invitation link. Successful acceptance opens the
  joined organization in the organization directory, including for drivers.
- The issuance or rotation RPC gives the server a one-time credential. The
  management endpoint sends only delivery status to the browser. The
  server-only adapter currently returns disabled without calling a provider.
  For a future Resend adapter, construct the link from the configured
  application origin as `/invitations/accept#<token>`. The acceptance page
  strips the fragment from the current history entry and keeps the token
  in memory until a same-origin POST. Exclude credentials from provider
  telemetry, link tracking, URLs sent to application servers, and logs.
  Losing the issuance response or failing delivery requires explicit
  rotation. There is no recoverable raw credential or email queue.
- Stage 1 migrations are sufficient. The existing authenticated issuance
  RPC still returns its one-time credential to its authorized caller.
  Review the public RPC and provider logging boundary before approving
  live delivery. No invitation email sender is enabled.
- Live delivery and F04.2B or F04.2C require owner approval. The isolated
  invitation coverage uses exact-ID fixture cleanup. The expired teardown case
  is covered by the local fixture regression.
- Local validation passed formatting, lint, type checking, build, 420
  application tests, and 12 repair-safeguard tests. Same-commit CI passed
  both jobs, including 761 SQL assertions.
- The first [hosted run](https://github.com/thegreatsloth47/fleet-manager/actions/runs/47236195596)
  caught Next.js restoring the invitation fragment after sign-in. The
  application fix updates the router's history as well as the address bar.
  The [second run](https://github.com/thegreatsloth47/fleet-manager/actions/runs/47237996369)
  confirmed fragment removal and caught a broad alert selector.
  The [third run](https://github.com/thegreatsloth47/fleet-manager/actions/runs/47239453915)
  reached the stale-version recovery and exposed a select-label lookup
  that differed from the accessible combobox name. Both test corrections
  preserve the original behavioral assertions.
- The [passing hosted run](https://github.com/thegreatsloth47/fleet-manager/actions/runs/47240875180)
  and [same-commit CI](https://github.com/thegreatsloth47/fleet-manager/actions/runs/47241969423)
  ran at `79c06e924d5a52cba42f5e0207f4d2f5cf8908d9`. The isolated ledger
  contained 13 migrations. The browser suite passed 18 tests, including
  mobile owner and admin management, role denial, stale refresh and
  invitation sign-in and rejection. The optional delivered signup email
  test was skipped. Four of eight hosted runs were used. No automated
  repair attempts were used.
- All 17 final manifests completed teardown. Exact-ID SQL confirmed zero
  survivors for 17 fixture organizations, 33 Auth users, their memberships,
  capability defaults, and one capability audit event. No F04 rows remained.
  Both documented temporary grants were revoked after every run. Membership
  writes, capability audit DELETE and direct vehicle UPDATE are denied to
  `service_role`, `authenticated` and `anon`. Final artifacts remain private.

### F04.2A final hosted invitation coverage

- [Hosted E2E](https://github.com/thegreatsloth47/fleet-manager/actions/runs/47245893542)
  at `ad6d614d276367a38c1679e38bf79cfe83274fd0` passed 20 browser tests.
  The optional delivered-signup-email test was skipped. New tests exercised
  authorized owner issuance, rotation and cancellation, admin issuance of
  allowed roles, confirmed-email redemption, wrong-account rejection and
  rejection of a second redemption. No invitation email was sent.
- [Same-commit CI](https://github.com/thegreatsloth47/fleet-manager/actions/runs/47245804237)
  passed application validation and 761 SQL assertions. Local validation
  passed formatting, lint, type checking, build, 427 application tests and
  12 repair-safeguard tests. The local cleanup tests cover expired invitation
  rows alongside pending, cancelled and accepted rows.
- All 19 manifests completed teardown. Exact-ID SQL found zero survivors
  for 19 fixture organizations, 40 Auth users, their memberships and
  capability settings, one capability audit event, and three invitations
  (one pending, one cancelled and one accepted). All three temporary fixture
  grants were revoked, including invitation DELETE. Direct invitation writes
  and invitation digest reads remain denied to `anon`, `authenticated` and
  `service_role`. The isolated migration ledger stayed at 13 versions.
- The invitation reports contained only fixture recovery attachments.
  Credential checks of the hosted browser logs, Next.js logs, manifests and
  invitation reports found no raw invitation tokens. The redemption test
  kept the real credential in the Node worker and passed a public marker
  through the browser. No captures were enabled for either invitation test.
- F04.2A used five of eight hosted runs and zero of three automated repair
  attempts across its validation and invitation follow-up. No migrations are
  required. Live delivery and F04.2C require owner approval.

### F04.2B operator management

- Owners and admins can create operators without accounts, correct names,
  link or unlink active members, retire operators, and review identity history
  at `/:organizationSlug/operators`. History shows actor, time, reason and
  before/after values, including unlink events caused by membership revocation.
  Reactivation leaves the operator unlinked. The existing RPCs and RLS enforce
  tenant scope, active membership, one operator per member, and retirement rules.
- The existing RPCs serialize changes and record the committed history. They
  accept no expected version for name corrections, so two authorized concurrent
  corrections can both succeed. The later committed name is displayed.
- Local formatting, lint, type checking, build, 451 application tests and
  12 repair-safeguard tests passed. [Same-commit CI](https://github.com/thegreatsloth47/fleet-manager/actions/runs/48198211956)
  passed at `bb8c27fbd044c7ae6dbb1289d16ec31688eca374`, including 761 SQL
  assertions. The SQL suite exercises linking versus membership revocation
  and retirement versus assignment creation under concurrent transactions.
- Hosted E2E is pending on `fleetfalcon-e2e` (`wbiefcpcamynmduexvjk`).
  The environment permits exactly `f/setup-environment`. After interactive
  CLI 3.5.0 login, the Management API confirmed the project is `ACTIVE_HEALTHY`.
  Three SELECT-only probes failed with PostgreSQL `28P01`. The pinned CLI
  failed as `supabase_admin` while initializing its temporary database role.
  The CLI 3.5.0 read-only query failed as `supabase_read_only_user`, and the
  standard Management API query failed as `postgres`. This points to database
  credential authentication beyond temporary-role creation. The cause of the
  credential failures is unconfirmed.
- No F04.2B hosted run was dispatched. No temporary grants, migrations,
  credential rotations, or project settings changes were made. Once an
  authorized isolated SQL connection works, verify the ledger and privilege
  baseline, apply the documented fixture grants, run the correlated hosted
  suite, verify exact-ID teardown, and revoke the grants. F04.2C and live
  delivery require separate approval.
