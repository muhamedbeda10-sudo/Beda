// ============================================================================
// §25 — whether the Planning module is open: the one switch. Closed, nobody
// sees it (menu, pages, permissions, the assistant's data and tools), its API
// answers 404, and nothing works a plan out in the background; its tables stay
// as they were left. To bring it back, set this to true and release: the
// automatic plan is worked out again within minutes of the start.
//
// The order sheet's changes (Administration → Order changes) are not part of
// it: they stay, under the permission 'view-planning' they always had.
// ============================================================================

export const PLANNING_ON: boolean = false
