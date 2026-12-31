# Ostoslista – plan (draft)

Status: draft. First round of decisions made (see "Decisions"); a few questions still open.

## Goal
A shared grocery list for two people, at `iironurmi.fi/ostoslista`, that works like a quick note on the phone but sorts itself in the order we walk through the store.

## How it will feel (main screen)
- Tabs at the top: **Groceries** and **Apteekki**. Tabs can be added and renamed.
- A text box at the top: type `juusto`, press enter, it lands in the right place.
- Below: the list, grouped by category with **small sub-headings** (e.g. "Juustot"), in the chosen store's walking order (Prisma by default).
- **Fix sorting on the go:** move an item to another category right on the list (drag it, or tap it and pick the heading). The app remembers that word → category, so next time it sorts itself.
- A store switch (`Prisma | S-market`) on the Groceries tab. Switching re-sorts the list **and** marks which store we are shopping at.
- Each row has an optional **quantity** (e.g. `2 kpl`, `1 kg`). Typing `2 maito` fills it automatically.
- Tap a row's checkbox = taken. Checked rows move to the bottom (greyed), so the "still to get" items stay at the top.
- **Shopping done** button: checked items are moved to history as one trip (date + store + items). Unchecked items stay on the list.
- **History** view: list of past trips (e.g. "Prisma, Sat 5.12. – 14 items"), tap to see the items and **add them again** to the list.
- The other phone sees changes within a few seconds (auto-refresh while the app is open).

## How sorting works
1. **Categories** (main level, e.g. Kukat, Kodintarvikkeet, Sipsit & popcorn, Juomat, Kahvi & tee, Maito & munat, Juustot, Leivät …). Optional sub-categories later, but sorting is by main category.
2. **Each store has its own category order.** Prisma: Kukat → Kodintarvikkeet → Sipsit → Juomat → Kahvi → Maito & munat → … S-market: its own order. Edited by drag-and-drop (or up/down buttons) in the admin page.
3. **Words → category.** A word list maps words to categories (`juusto`, `brie`, `emmental`, `maito`, `kevytmaito` …). We start with a list of a few hundred common Finnish grocery words.
4. **Recognising a new item**, in this order:
   - exact word match (`maito`)
   - Finnish compound words: the end of the word (`briejuusto`, `vuohenjuusto` → ends with `juusto`), and any word in a phrase (`bri juusto`, `brie juusto`)
   - quantities and extra words are ignored (`2 x maito`, `maito 1l`, `luomu maito`)
   - typo check (`maitko` → "Tarkoititko: maito?")
   - still unknown → the item goes under **Muut** (Other) without interrupting. You can fix it right on the list (see below), or later in the admin page.

## Admin page
- Members and login links (already in the template).
- Categories: add / rename / delete, optional sub-categories.
- Words: see which words map to which category, move or delete them. A list of **unknown words** (items that landed in Muut) to classify or fix typos (`maitko` → "Did you mean maito?").
- Stores: per store, the category order. Add new stores (e.g. Lidl) later.
- Tabs: add / rename, choose which stores a tab uses (Apteekki probably has no sorting).

## Data we store (also for later suggestions)
- Every item on the list: text, category, who added it, when, who checked it, when.
- Every finished trip: date, store, who pressed "done", and the items.
- This history is what later powers "you usually buy coffee every 2 weeks" suggestions.

## Phases
**Phase 1 – usable list (first version to try in a real shop)**
Tabs, adding items with quantity, auto-sort by category with sub-headings, moving items between categories on the list (learns the word), Prisma/S-market order, checkboxes, Shopping done, trip history with "add again", auto-refresh between phones, admin for categories/words/store order/unknown words, personal login links, phone-friendly UI ("Add to Home Screen").

**Phase 2 – polish**
Full change log (who changed what, undo), sub-category ordering, better typo suggestions.

**Phase 3 – smart features**
Suggestions based on purchase rhythm, "describe a meal → add ingredients" with AI, a read-only access for an AI assistant to read the list.

## Technical notes (for Claude / developers)
- Built on the existing template: Node 22, `node:sqlite`, zero npm packages, plain JS frontend.
- `BASE_URL=https://iironurmi.fi/ostoslista`. Choose this before sending login links (changing it breaks links).
- New tables in a new migration: `lists` (tabs), `stores`, `categories` (with optional `parent_id`), `store_category_order`, `keywords` (word → category), `list_items`, `trips`, `trip_items`. The template's example `items` table is replaced.
- Word matching is pure logic in `src/logic.js`, fully tested in `test/logic.test.js` (compound words, typos, quantities).
- The other phone sees changes by refreshing automatically every few seconds while the app is open (no extra server tech needed).

## Decisions (2026-12-06)
- **Access:** each person gets their own secret login link (resettable from admin). The app records who added / checked / finished.
- **Unknown words:** no pop-up. They go to **Muut**; fix them by moving the item on the list (learned automatically) or in the admin page.
- **UI language:** English (product names stay Finnish).
- **In v1:** auto-refresh between phones, quantity field, "add again" from history. Change log waits for phase 2 (basic "who added / checked" is still stored).

## More decisions (2026-12-06)
- **S-market** starts as a copy of the Prisma order.
- **Apteekki** is a plain list, no categories or sorting for now.
- **Server:** the Hetzner server is already running another app behind a shared Caddy. Ostoslista is added next to it (see docs/HOSTING.md).

## Named lists inside a tab (2026-12-15)
Things we don't buy on this trip (potatoes for Christmas) go to a **named list** in the same tab, such as "Later" or "Joulu". Named lists are folded under the main list, work like it (headings, editing, dragging; decision 0012) except that items are not ticked there, and are skipped by "Shopping done". Move one item back with ↑, or the whole list with "Add all to main list". No return dates: we would not remember to set them. See decision 0008.

## Status
Phase 1 built (2026-12-06), not yet deployed. Category order is edited with ↑/↓ buttons, and items are moved between categories from the item's edit panel (drag-and-drop may come later).

## Prisma default order (from the user, 2026-12-06)
Starting point; categories can be added, renamed and reordered later in the admin page. S-market starts as a copy of this order.

1. Kukat
2. Kodintarvikkeet
3. Sipsit & popcorn
4. Virvoitusjuomat
5. Kahvit & teet
6. Kananmunat
7. Juustot
8. Leivät
9. Rahkat
10. Maidot
11. Jogurtit
12. Kermat
13. Voit & levitteet
14. Leikkeleet *(placed by Claude, to be rearranged)*
15. Liha *(placed by Claude)*
16. Kala *(placed by Claude)*
17. Pastat
18. Riisit
19. Puurot
20. Mausteet
21. Jauhot
22. Valmisruuat (example words: pinaattiletut, nakkimuusi)
23. Hedelmäsoseet
24. Lapsen ruuat
25. Talous- ja vessapaperit
26. Pesuaineet *(placed by Claude)*
27. Hygienia *(placed by Claude)*
28. Vaipat
29. Hedelmät *(placed by Claude)*
30. Vihannekset
31. Juurekset
32. Jäätelöt
33. Pakasteet
34. Roskapussit

**Muut** (unknown items) is always shown first so they get noticed.
