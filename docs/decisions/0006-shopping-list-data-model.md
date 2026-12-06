# 0006. Shopping list data model and word-based sorting

Date: 2026-12-06 · Status: Accepted

## Context
Two people share a grocery list that should sort itself in the order we walk through a store (Prisma by default, S-market as an option), learn new words, and keep a history of what was bought where, for future suggestions.

## Decision
- **Categories** are shared by all stores. Each **store** has its own walking order (`store_order`). Items are grouped by category only (no position inside a category).
- **Words → category** (`keywords`). A new item is matched by: the whole name, each word (last word first), the end or start of a compound word, common Finnish endings, and finally a typo check (shown as "Did you mean…?"). Unknown items get no category and show under "Muut".
- Moving an item to a category on the list saves its name as a **learned word**, so it is sorted automatically next time.
- **Tabs** (`lists`) can be sorted (by store) or plain (Apteekki). The store picked on the tab is the store saved with "Shopping done".
- **Shopping done** copies the checked items into `trips` / `trip_items` (store name kept as text) and removes them from the list. This history is the base for later suggestions.
- The template's example `items` migration was replaced in place, because the app had never been deployed. From now on, only new migrations.
- Starter data lives in `src/seed.js` and runs once, inside migration v2.

## Consequences
- Sorting is simple to understand and edit. Finer order inside a category would need sub-categories (a new migration).
- Word matching is plain rules, no AI and no extra packages. It will sometimes guess wrong; moving the item fixes it for good.
- No full change log yet (planned for phase 2), but every item and trip records who added, checked and finished it.
