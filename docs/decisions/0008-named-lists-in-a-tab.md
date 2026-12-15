# 0008. Named lists inside a tab ("Later", "Joulu")

Date: 2026-12-15 · Status: Accepted

## Context
Sometimes an item is on the grocery list but we are not buying it on this trip (potatoes for Christmas). It should stay out of the way in the shop without being forgotten.

## Options considered
- **A "Later" flag with an optional return date.** Simple, but only one shelf, and we would not remember to set dates.
- **A separate tab.** Already possible, but items would have to be typed again, lose sorting, and could not be moved back with one tap.
- **Named lists inside a tab (chosen).** A tab has its active list plus any number of named lists.

## Decision
- New table `sublists` (tab, name, position). `list_items.sublist_id` says which named list an item is on. `NULL` means the active list, so every existing item stays where it was.
- Named lists belong to one tab and use the same categories, so items keep their sorting when moved back.
- Any member can create, rename and delete named lists (it is part of shopping, not set-up). Deleting a named list deletes its items.
- "Shopping done" and "Add again" from history only look at the active list. Items on a named list cannot be ticked. Moving an item to a named list takes it out of the cart.
- "Add all to active list" skips items already on the active list, so nothing is doubled.
- No dates or automatic return.

## Consequences
- One additive migration (v3). Old data needs no changes.
- Dates could be added later as an extra column on `sublists`, if we ever miss them.
