# Resume FleetFalcon F02 when the owner restarts development

Complete only F02, the mobile online management milestone, on `f/setup-environment`.
Check Git status and read `AGENTS.md`, the F02 row and progress log in
[V1_BACKLOG.md](V1_BACKLOG.md). The existing checkpoint `7823bd7` already contains
the unfinished work. Use `git diff 2fb5267..7823bd7 -- src/app/globals.css src/app/layout.tsx e2e/presentation.spec.ts`
to review it. Limit any blueprint reading to the relevant workflow sections.

- `src/app/globals.css` adds responsive forms, touch targets and focus styles.
- `src/app/layout.tsx` adds the keyboard skip link and its focus target.
- `e2e/presentation.spec.ts` covers the public account handoff, the mobile
  owner journey, read-only history and keyboard skip navigation.

Verify that at 320 px an owner can create an organization and vehicle, record
mileage, assign maintenance, save service and see the updated next-due value
and dashboard alerts. Check for horizontal overflow, readable forms and history,
44 px primary controls, visible keyboard focus and skip-link behavior. Confirm a
read-only member can view service history and that the write request returns
403. Confirm the F01 public page fits phone and desktop and opens account entry.

Start with targeted browser checks. Prior formatting, lint, type checking and
378 application and 12 repair tests passed before the final CSS adjustment.
Final build completion and browser results for F02 remain unconfirmed. At
milestone completion run formatting, lint, type checking, application and
repair tests, and the build. Use the existing hosted runner for the shared
F01/F02 regression and verify CI on the same commit. Follow
[e2e/AUTOMATION.md](../e2e/AUTOMATION.md), confirm the isolated Supabase project
`wbiefcpcamynmduexvjk`, inspect persisted state, and preserve prior run evidence
and repair limits. The runner requires a clean committed checkout.

Preserve the existing backend, tenant isolation, RLS, authentication and tests.
Keep commits on the development branch. Avoid production deployment, main merges,
new paid services and changes to repair automation without a demonstrated need.
Record commit and run results and any remaining blockers in `V1_BACKLOG.md`.
Stop for owner review after F02. F03 requires D01 contract and migration approval.
