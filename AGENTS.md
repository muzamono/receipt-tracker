# AGENTS.md — kira-kira (Receipt Tracker)

Global rules for all tasks live in Unsloth custom instructions and the workspace AGENTS.md. This file carries only project-specific context; do not restate global rules here.


Repo: https://github.com/muzamono/receipt-tracker
Status Dec 2026: working local app pivoting toward subscription mobile apps.
Stack today: FastAPI backend, PostgreSQL in Docker (port 5433), React/Vite frontend, Gemini API receipt extraction, CSV export, monthly breakdown views.

## Runbook
- Backend: run uvicorn from `receipt-tracker/backend/` with `--host 0.0.0.0`.
- Frontend: run from `receipt-tracker/frontend/` with `npm run dev -- --host`.
- `.env` requires a hardcoded absolute path in `database.py`.

## Known gotchas
- `receipts.status` has a CHECK constraint allowing only 'pending', 'processed', 'failed'. Alter the constraint before adding any new status.
- Latest pushed commit: ed93ef5 (Nov 26, 2026).
- Uncommitted local work in progress: duplicate expense detection at save time (normalized partial merchant matching, backend only), photo hash check before the Gemini call, delete confirmation that also removes the receipt photo, UI refresh (black/ink buttons with amber highlight, Expenses grouped by day with compact rows, bottom-sheet add form).
- Set aside deliberately: batch processing of multiple receipts.

## Completed change list
Mobile viewport fix; no image save on failed extraction (save-anyway prompt); rerun extraction on saved photos; item breakdown for manual input; `expense_items` table with dashboard item search; specific failure reasons on extraction errors.

## Agent roles (target structure)
### Backend
Scope: `backend/**`. Auth, quotas, extractor interface, API contract.
Do not touch frontend except via flagged API contract changes.
### Mobile
Scope: new Expo app. Reuses backend API only; no duplicated business logic.
### QA
Scope: tests and CI only. Never edits feature code; files issues instead.
### Design
Scope: UI tokens (black/ink buttons, amber highlight), grouping layouts on Expenses page.

## Open decisions (NOT confirmed, do not act as settled)
- Mobile platform: Expo React Native proposed, unconfirmed.
- Billing: RevenueCat-style IAP aggregator proposed, unconfirmed.
- Paywall: unlimited manual entry plus 5-10 free extractions/month proposed, unconfirmed.

## Roadmap phases
0. Repo scaffolding (role files, tests, CI)
1. Auth and entitlements backend (prerequisite for everything)
2. Expo MVP: login, capture, receipt list, monthly breakdown
3. Subscriptions and store listings
4. Steady-state agent maintenance with weekly human checkpoint