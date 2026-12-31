# 0012. Named lists work like the main list, except ticking

Date: 2026-12-31 · Status: Accepted (adds to [0008](0008-named-lists-in-a-tab.md))

## Context
Named lists ("Later", "Joulu") were shown as a simple flat list. Items there could not be edited, sorted under another heading or dragged, so the same tab had two ways of working.

## Options considered
- **Fully the same,** with ticking, a cart and "Shopping done" on each list.
- **The same except ticking (chosen).**

## Decision
- Named lists use the same code as the main list: headings, editing in place, dragging, typo suggestions and "Add word".
- Items are ticked only on the main list, so parked items cannot end up in the cart by accident. ↑ takes one item to the main list, "Add all to main list" takes them all.
- Dragging an item to another list keeps its heading and teaches the app nothing about the word. Dragging within a list changes the heading, as on the main list.
- Named lists stay folded until tapped, so they take little space.

## Consequences
- No database change. `GET /api/lists/:id` now returns `groups` for each named list instead of a flat `items`.
- Improvements to the main list reach named lists too.
- If we start shopping straight from a named list, revisit ticking.
