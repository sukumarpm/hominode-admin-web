# Minimum compatibility fixes — 29 November 2026

No Firestore/Storage rules, historical records or financial settlement logic changed. No deployment or application publication occurred.

- Resident `getResidentBillingV2Receipt` output preserves the legacy schema-v1 keys and verifier labels. Only an authorized Community Admin receives the additional `resident` projection and named verifier. Financial validation and scoped authorization remain intact. Resident Flutter parsers were not loosened or modified.
- `HOMINODE_MANAGED_OPERATIONS_ENABLED` is a deployment-owned environment variable. Absent or anything other than exactly `true` means OFF. `manageCommunityOperation` rejects authorized mutations, including retries, before writes while OFF. Request fields cannot activate the gate. Context advertises `operationsEnabled`; when OFF it omits the resident directory contents.
- Admin Web retains existing authorized reads and hides management/history controls unless context explicitly advertises activation. Flutter retains Admin/Resident vehicle reads where live rules already authorize them; new Security/Resident parcel reads remain gated to avoid premature permission failures. No client flag authorizes server mutations.
- Resident vehicle service keeps legacy own-vehicle create/update/removal transport while OFF (or if the new context endpoint is not deployed). Existing live Firestore rules remain authoritative. It does not fall back on other context errors, after a managed callable failure, or for managed/inactive/foreign records. Legacy removal keeps its existing hard-delete semantics; confirmation wording does not falsely promise retained history. Managed mode continues audited soft-deactivation. Admin Web's previously read-only operations remain read only while OFF.

Activation is NOT approved. Keep the environment variable unset. Before any later enablement, retire legacy direct writers and approve/test the narrow rules cutover identified in the production preflight. Deploy context and mutation configuration consistently; client visibility is not an activation control. When disabling, disable the mutation function first. No configuration values were set in production here.

Focused verification:

| Gate | Result |
| --- | --- |
| Receipt + operations backend unit tests | 58 PASS |
| Receipt + operations emulator checks, including disabled gate and original-rule legacy CRUD | 17 PASS |
| Web operations and receipt review tests | 31 PASS |
| TypeScript | PASS |
| Shared Flutter operations widgets | 8 PASS |
| Resident Flutter service/modal/receipt/actual-backend contract | 11 PASS |
| Admin Flutter navigation integration | 17 PASS |
| Security Flutter startup integration | 4 PASS |
| Shared Flutter analyze | PASS, no issues |
| Changed Resident file analysis | No errors; existing screen logging info remains |

The receipt unit oracle loads the immutable legacy implementation at `312a0d0` and compares full actual responses on the same isolated unit-store history; the named-verifier case checks that Resident labels remain identical while Admin enrichment is retained. The Flutter contract test invokes the current backend receipt projection on the existing isolated unit fixture and parses that output with the unchanged strict Flutter parser. These tests require Node dependencies installed under `functions/` and the Git history object `312a0d0` (fetch the branch history in shallow CI checkouts). No production receipt/payment data is used.

Mandatory remaining release blocker: managed activation still requires legacy-client retirement/adoption and an approved, independently tested rules cutover. Signed release builds/device/store gates and stage-specific deployment approval remain required before production publication. The earlier preflight's unrelated rules/chat changes are not approved by these compatibility fixes.
