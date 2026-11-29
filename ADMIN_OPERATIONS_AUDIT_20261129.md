# Admin operations audit — 29 November 2026

## Scope and source control

No production writes, receipt replacements, deployments, mobile publications, resets, or merges were performed. All transaction fixtures ran in unit tests or `demo-*` emulators.

| Repository inspected | Initial checkout | Feature source / action |
| --- | --- | --- |
| Admin Web | `production-readiness-v1`, `cb4d9e0`, clean | Fetched origin; isolated branch `feature/admin-operations-audit-20261129` from `origin/production-readiness-v1` at `6b82240` |
| Mobile/Functions (`lyvo1`) | `review/visitor-policy-readiness-20261114`, `eb6eb7d`, substantial uncommitted work | Fetched origin; compared ancestry. Isolated branch `feature/community-operations-audit-20261129` from `origin/feature/ios-upi-app-selector-20261127` at `312a0d0`, a descendant 92 commits ahead of the inspected HEAD |
| Resident Web | `community-email-routing-prep-20261101`, `2f8bd91`, substantial uncommitted work | Fetched and compared with remote `f592389`; inspect only |
| User's active workspace | `feature/direct-upi-bank-verification-20261118`, `e8cd868`, substantial uncommitted work | Preserved. Feature worktrees are under `.workstreams/`; the active startup-gate edit was untouched |

The primary repositories, UI review worktrees, and their uncommitted work were preserved. No applicable AGENTS.md was found. Public Firebase configuration was checked for presence without printing values. The Admin build used a local ignored link to the primary `.env.local`. An ignored Admin Flutter public configuration link was used for local testing; neither link is included in commits.

The Admin receipt-access change already present but uncommitted in `lyvo1/functions/src/billing_v2_receipt.js` was applied as a checked patch to the newer feature source, preserving the existing settlement validation. Other uncommitted work was not silently copied or committed.

## Code audit and implementation matrix

Web paths below are relative to Admin Web; Flutter/Functions paths are relative to the mobile repository. “Before” describes source inspected, not an assertion about the deployed production binary or rules.

| Item | Current implementation / root cause found before changes | Files changed or inspected | Web status | Mobile status | Required change / result |
| --- | --- | --- | --- | --- | --- |
| Account deletion page and details | Latest grouped detail commits were remote-only. Existing handover/assisted actions use scoped callables. Custom detail overlay lacked native dialog behavior. Tests still expected obsolete text. | Web `src/AccountDeletionRequests.tsx`, `src/components.tsx`, `src/styles.css`, corresponding tests; mobile `account_deletion_requests_screen.dart`, `services/account_deletion_review_service.dart`, `widgets/assisted_deletion_dialog.dart` inspected | Latest layout retained; native modal, focus wrapping, Escape handling, initial heading focus, review due field, and responsive groups validated | Existing Admin financial review and assisted verification retained; Resident/Security request flows retained | Preserve every review action and backend financial prerequisite. Removed duplicated handover-note label. No deletion policy or financial mutation changes |
| Additional V2 / legacy / recurring bills | V2 already has structured authoritative balances and charge lines. Legacy bills fell through generic details. Some tests expected duplicated table amounts. | Web `src/pages.tsx`, `src/test/billingV2.test.tsx`, styles; existing Create Additional Bill / recurring components inspected | V2 and Create Additional Bill retained. Legacy details now have grouped fields, recorded breakdown when available, full copyable ID, and explicit legacy limitation | Current V2 additional/recurring billing and established mobile designs retained | Never infer V2 allocations or credits for a legacy record |
| Payment table and details | Short list references already exist. Details conflated legacy transaction/reference fields and lacked copy controls. Admin Web did not recognize screenshot-free bank reports supported by backend/mobile | Web `src/components/PaymentReview.tsx`, `src/models.ts`, `src/pages.tsx`, `src/CopyValue.tsx`, tests | Short table references retained; full copyable proof/internal transaction/bank reference fields; bank credit review uses existing `verifyReportedDirectUpiV2` with explicit amount/reference/date/attestation and duplicate lock | Existing Admin bank-credit verification retained; Resident receipt contract tested | No settlement calculation, recorded amount, UTR, evidence, verification authority, or financial authorization rule was changed |
| Submitted receipt image / official receipt / print | Preview loaded a blob from a same-community path without comparing exact proof context or metadata. A real poster object's ID/path was not supplied. Committed backend source permitted Resident receipt reads only; Admin access was a separate uncommitted patch | Web `src/actions.ts`, `PaymentReview.tsx`, styles/tests; backend `functions/src/billing_v2_receipt.js`, receipt tests/helper; `storage.rules`, `payment_v2.js`, `payment_verification.js` inspected | Exact path, object metadata, generation when recorded, type and size checked. Full path copyable. Official receipt includes dates, resident/unit, transaction, received/allocated/excess amounts. Multi-page print tested | Resident receipt parsing regression tests pass; Admin uses same authorized backend projection | Assigned active Community Admin can read only authorized-community settlements. Super Admin/foreign/inactive Admin denied. Immutable settlement and ledger validators unchanged. Actual reported poster remains UNVERIFIED |
| Resident vehicles | Resident schema uses `name/type/plateNumber`; Admin schema uses `vehicleNumber/vehicleType`. Admin registration passed its own UID. Direct rules authorized from old data without immutable ownership protection. Hard deletion left parking references. Resident modal could keep Save disabled after typing and closed before persistence | Backend `functions/src/community_operations.js`, rules/index/tests. Web `src/CommunityOperations.tsx`, data/policy/tests. Flutter shared package, vehicle screen wrappers, `parking_service.dart`, Resident vehicle service/modal/screen/tests | Authorized create/correct/deactivate plus readable resident/unit association and Admin history | Admin selects actual Resident; Resident keeps its existing form design, awaits persistence and exposes deactivation; Security read-only screen. Both aliases written/read. Inactive registrations excluded from parking choices | No destructive removal. Deactivation blocks parking references. Resident's misleading “Parking Slot” field now correctly labels stored `color`. Local-file photo picker did not upload; unsupported upload controls removed, existing photo field retained |
| Parcels / deliveries | Admin Web read only. Checked-in Admin Flutter had hardcoded 2025 records, local list mutations, and a fake “Reminder sent” result. No persisted Security/Resident parcel workflow found. Generic parcel rule reads were too broad | Same backend operations/rules/tests; Web operations page; Flutter shared package; Admin parcel screen and navigation; Security/Resident dashboard entry points | Log/correct pending entries, collect with recipient and server staff/time, cancel with reason, and Admin audit history | Mock screen replaced with persisted cards. Admin/Security manage; Residents view only their own records. No fake reminders or notification-success claims | Collected/cancelled entries are final. No destructive deletion, reassignment, or client-authored collection timestamps. Historical records with ambiguous ownership require reconciliation |
| Platform parity | Features differ by role. Resident Web delivery route explicitly says unavailable; vehicle surface is read only. Resident Web also has newer remote/local statement/PDF work | Admin/Resident/Security apps and both web repositories inspected | Admin operations complete in feature branch; Resident Web deliberately not edited | Role-appropriate operations share backend contract; existing billing/deletion screens retained | Resident Web parity remains partial, documented rather than overwriting its uncommitted work |
| Permissions and audit | Vehicles allowed unsafe direct edits; parcels used generic CRUD. New client buttons require authenticated persistence and community checks | `firestore.rules`, `functions/src/community_operations.js`, `functions/src/index.js`, emulator tests; existing financial/deletion callables inspected | Controls use server-projected role and fresh client authority; server remains authoritative | Same App Check callables, same scope/version contract | Vehicle/parcel direct writes and forged history denied. Every mutation atomically appends before/after + actor/time. Financial rules unchanged. Parking rules reject foreign/inactive vehicle assignments |

## Actual and new storage contracts

Existing vehicle documents have two client schemas: Resident writes `userId, communityId, name, type, plateNumber, color, photoUrl?, createdAt, updatedAt`; Admin writes `userId, communityId, buildingId, vehicleNumber, vehicleType, registrationDate` plus Admin display metadata. Neither original delete service repaired `parkingSlots.vehicleId` references.

New `vehicles/{id}` writes both type/number aliases, with server-derived `residentId=userId`, `communityId`, `flatId`, `buildingId`, `residentName`, `flatLabel`; editable `name,type,plateNumber,color`; `status=active|inactive`, integer `version`, server actor/time fields. Existing extra fields, including `photoUrl`, are preserved on edits. Client-selected owner/unit/community fields are never trusted. An active approved current Resident and a matching occupied flat/building are required for creation/correction. Legacy records with missing community, conflicting owners/units, or stale explicit parking references fail closed; there is no silent migration.

There was no canonical persisted parcel writer in the inspected active Flutter screen. New `parcels/{id}` uses the same server-derived resident/unit/community fields, `courier,trackingId,notes`, `status=pending|collected|cancelled`, server `receivedAt/receivedBy`, collection `collectedAt/collectedByUid/collectedBy`, or cancellation `cancelledAt/cancelledBy/cancellationReason`, plus `version` and actor/time fields. Legacy `overdue` pending entries can be corrected/collected; unsupported or final states cannot. Corrections cannot reassign recipients or change collection history.

Both use `{collection}/{id}/history/{eventId}` for immutable transactional before/after audit events. `communityOperationRequests/{hash}` deduplicates retries and denies client access. Edits require the version displayed to the operator. The same request ID with changed terms is rejected. Directory context is community-scoped, self-only for Residents, omits phone numbers, and fails rather than truncates above 1,000 profiles.

| Role | Vehicles | Parcels |
| --- | --- | --- |
| Community Admin | Read/create/correct/deactivate assigned community; audit read | Read/log/correct pending/collect/cancel pending; audit read |
| Resident | Own registration read/create/correct/deactivate | Read own canonical `residentId` records only |
| Security | Read assigned community only | Read/log/correct pending/collect/cancel pending; audit read |
| Super Admin, unauthenticated, foreign/inactive profiles | Denied | Denied |

## Receipt data concern — separate from code changes

Affected production payment/proof ID, community and exact object generation: **not supplied / UNVERIFIED**. No production receipt document or Storage object was fetched, changed, deleted, or replaced. The poster cannot be attributed to a specific historical reference from the pasted text alone. A text-only request for the full payment/proof ID and community was issued.

Trace established from source: proof stores `receiptPath`; expected shape is `payment_receipts/{communityId}/{billId}/{residentUid}/{paymentId}.{extension}`. Preview uses authenticated Storage blob access, never a promotional fallback asset. Storage rules restrict read scope and make evidence uploads create-only. Server verification also checks object identity/metadata and records generation. Metadata validates association, not whether image pixels depict a bank receipt.

Safe follow-up once the exact reference is available: read only the proof and linked bill, compare bucket/path/object generation and custom metadata (`paymentId,billId,communityId,residentUid`), inspect original bytes, and record the finding separately. If the resident uploaded an unrelated image, preserve it. Rejection/resubmission for a still-pending proof must follow existing authorized workflows. A settled proof requires a separately approved support/accounting correction; never rewrite historical evidence or fabricate a replacement receipt.

## Validation

| Check | Result |
| --- | --- |
| Admin Web full Vitest, `--maxWorkers=2 --testTimeout=20000` | **890/890 PASS**, 40 files |
| Admin Web TypeScript and production build | **PASS**, existing public Firebase/App Check environment present; bundle-size warning only; no deploy |
| Local offline Playwright presentation checks | **4/4 PASS**: 360/1280px forms and legacy bills; deletion groups/focus/Escape; complete 60-allocation multi-page PDF with unrelated UI hidden |
| Functions focused unit suites | **183/183 PASS**: operations, V2 payment/receipt, account-deletion request/eligibility, assisted deletion |
| Firestore + Storage demo emulators | **15/15 PASS**: role/community isolation, denied direct CRUD/history forgery, retries, parking, receipts and Admin receipt scope |
| Shared Flutter operations widget tests | **6/6 PASS**, including 360px layout and duplicate save |
| Admin Flutter focused tests | **45/45 PASS**, navigation/routes/modules and billing/payment review |
| Resident Flutter focused tests | **8/8 PASS**, vehicle service/modal persistence and receipt parsing |
| Security Flutter focused tests | **42/42 PASS**, startup, deletion request and dashboard counters |
| Shared package analyze | **PASS**, no issues |
| Changed-file Flutter analyze, warnings/infos nonfatal | **PASS with existing warnings/infos; no errors**. Full-app analyze runs are not clean (legacy/demo files and missing imports); repository-wide release readiness not established |
| Broad initial Functions test attempt | **Not a green release gate**: 1,319 passed, 16 failed, 531 skipped. Includes emulator-only suites invoked outside emulator, existing deletion actor expectation, missing ignored Admin configuration, logging/static fixture tests. Focused supported checks above passed after configuration was present |
| Production binary, deployed rules/functions, real receipt object, device/end-to-end app release | **UNVERIFIED**; no deployment or production test writes |

Browser artifacts are local ignored `test-results/` files: `deletion-details-360.png`, `legacy-bill-360.png`, `legacy-bill-1280.png`, `verified-receipt.pdf`. No test fixtures are imported into production entry points.

## Release readiness and remaining constraints

**Ready for source review; not approved for production release.** Preserve the latest uncommitted billing/statement/startup/notification work when integrating. No primary branch was merged.

Release review must coordinate the new callables, updated web/mobile clients and final rules. Old released vehicle clients write directly; the final deny-direct-write rules would disable those mutations. A version/adoption or explicit compatibility rollout is required before approving rules deployment. No migration or rollout is executed here.

Real poster provenance and deployed mobile parcel behavior remain unverified. Resident Web parcel management remains unavailable, by inspected route. Historical ambiguous vehicle/parcel records and stale parking pointers need scoped reconciliation, not automatic rewriting. Collected/cancelled parcels and deactivated vehicles have no destructive removal/reactivation workflow in this change. Notifications/reminders are not implemented or falsely reported. Full repository analyzer/broad suite failures must be reconciled before a production release is declared.

## Review commits

| Scope | Repository / feature branch | Tested implementation commit |
| --- | --- | --- |
| Server authorization, audit persistence, rules, Admin receipt projection and tests | hominode-app / `feature/community-operations-audit-20261129` | `96d4898` |
| Admin/Resident/Security Flutter integration and shared package | hominode-app / `feature/community-operations-audit-20261129` | `0e2ea37` |
| Admin Web deletion, bills, payments/receipts, operations and UI tests | hominode-admin-web / `feature/admin-operations-audit-20261129` | `c28aaaf` |

These are review branches. Production source branches were not merged or deployed. This report is committed separately so implementation commits remain reviewable.
