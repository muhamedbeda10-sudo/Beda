# Hadi in the quality application

Hadi 0.16.0 for the check before a merge. The library on the pages is `hadi-ui` 0.17.5: its colours, sizes and fonts only (`adopt.css`, `fonts.css`, `tokens.json`). The windows, messages and tables are the application's own, so a repair inside a component of the library does not reach them.
Way: existing. The line: `docs/line/`, written by `hadi-gate` and never by hand.
The application's own rules are in `CLAUDE.md` and stand above Hadi.

This repository is public: roles and not names here, and no customer names, item codes or real figures.

## The check before a merge

`hadi-gate` marks a pull request red while a gate of Hadi is open, and its own `merge` command refuses it. The merge button on GitHub still works, and deploys, until a ruleset on `main` requires the status check `hadi-gate` (Settings, Rules, Rulesets; source: GitHub Actions). A pull request from a copy of the repository (a fork) gets no result. Its text: "The gates are kept by a program" in `skills/hadi/gates.md` of Hadi.

- Every change to the code belongs to a piece. A small one: `node .github/hadi-gate.mjs new "<name>" --way short`, then `start 6`, `pass 6`, `start 7`, `pass 7`, `start 8`, `pass 8`, each when it happens. Changes to Markdown and to `docs/` need none.
- Before a merge: `node .github/hadi-gate.mjs check --pr <number>`. To merge: `node .github/hadi-gate.mjs merge <number>`. When something may be merged and released without asking stands in `CLAUDE.md`; a green check alone is not enough.
- A merge to `main` goes straight to the factory.
- To renew the check: `init` from the newer Hadi, on a branch of its own, as a short piece with a `decide permission` that names `hadi-gate`. It waits for the owner's own comment.
- A `.sql` file that drops a table or a column, empties a table, holds `delete from` (inside a function too), or changes policies, roles or grants waits for the owner's own comment on the pull request.

## Decisions

| Date | Decided | Refused | Why |
|---|---|---|---|
| 2026-12-24 | The check before a merge is installed, asked for by the owner | Renewing the library or changing a page with it | The request was the check alone |
| 2026-12-24 | Assumed: no standing rule to pass a gate without the owner (`goOn` is false) | | The owner wants to see the plan of larger work and say yes once |
| 2026-12-24 | Assumed: the workflow runs on `pull_request` (`public` is true) | `pull_request_target` | GitHub blocks that event in public repositories by default since December 2026. A change under `.github/` could rewrite its own judge, so it is read by eye |
| 2026-12-24 | The library goes from 0.5.2 to 0.17.3, with no page or flow changed; the application's own windows hold their buttons for 350 ms after a press opens them or brings their next question | Moving pages to the library's components | The request was the version. The fault of the double press was in the application's own window too |
| 2026-12-24 | The library goes from 0.17.3 to 0.17.5. Its first urgent repair is made here too, for the application's own windows, menus, lists and messages (`client/src/lib/pressGuard.ts`): the second press of a double one that closed a window presses nothing under it. The second, a bar for saving behind a menu at the foot, does not touch the application: it has no such menu | Hadi's css lines for the wait: they name the library's windows, which the pages do not use | Windows of its own do not get the library's repair |
| 2026-12-26 | Planning is closed for everyone, the assistant too, by one switch (`shared/src/planningSwitch.ts`); its tables stay as they are, and nothing works a plan out in the background. The order sheet's changes are a page of their own under Administration, with the permission they had (`view-planning`) | Deleting the code or the data; the changes inside Data import, which would close them to whoever may not import | Asked for by the owner. To open it again: the switch to true, and a release |
