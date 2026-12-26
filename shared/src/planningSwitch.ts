// ============================================================================
// §25 — whether the Planning module is open: the one switch. Closed, nobody
// sees it (menu, pages, permissions, the assistant's data and tools), its API
// answers 404, and nothing works a plan out in the background; its tables stay
// as they were left. To bring it back, set this to true and release: the
// automatic plan is worked out again within minutes of the start.
//
// Two things to look at on that day: an automation that read the plans stopped
// itself while it was closed and is resumed by hand; and whoever was given
// 'view-planning' meanwhile, for the order sheet's changes, gets Planning too.
//
// The order sheet's changes (Administration → Order changes) are not part of
// it: they stay, under the permission 'view-planning' they always had.
// ============================================================================

export const PLANNING_ON: boolean = false
