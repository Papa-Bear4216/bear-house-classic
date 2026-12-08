# LEDGER.md — Bear House Classic

Append-only cross-agent ledger. Rules: see `AGENTS.md` → "Session ledger".
Newest entries at the bottom. Never edit or delete entries; corrections are new
entries referencing the original date. Metrics are tool-reported or `not metered`.

---

## 2026-12-02 — Kimi (orchestrator) — Agent contract + ledger adopted
**Metrics:** Kimi K3, web session · tokens `not metered` · ~15 min · 3 files (AGENTS.md, LEDGER.md, .github/copilot-instructions.md)
- Added canonical `AGENTS.md`; existing `CLAUDE.md` kept as the deep architecture
  document and referenced from AGENTS.md; Copilot pointer added. (PR pending)
- Next agents: read `AGENTS.md`, then the last ~20 entries of this file before
  starting work.

## 2026-12-08 — Grok 4.7 (Cursor cloud) — Shopping tabs dropped uncategorized items
**Metrics:** Grok 4.7, standard effort · tokens `not metered` · wall time `not metered` · 15 files
- Pantry tabs kept only an exact category match (`Groceries` / `Household` / `School` / `Other`). Hermes stored `General` when the model omitted a category, and the tool enum offered `Personal` instead of `School`, so those rows never appeared. The Kitchen card counted `bought`, while the list uses `completed`.
- Every unpurchased item now maps to one tab. Blank, `General`, or unknown labels use a keyword guess, otherwise Other. `Personal` maps to Household. Tab badges and the "to buy" count share that rule.
- Claude and Gemini `addShopping` (and a shopping `genericAction`) sanitize the category onto a real tab before the client saves it. School replaced Personal in the tool enum. Aliases such as `groceries` or `Personal` are kept instead of dropping the action.
