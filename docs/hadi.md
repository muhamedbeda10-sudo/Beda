# Hadi in the quality application

Hadi 0.17.1 for the check before a merge. The library on the pages is `hadi-ui` 0.5.2; renewing it is separate work and has not been agreed here.
Way: existing. The line: `docs/line/`, written by `hadi-gate` and never by hand.
The application's own rules are in `CLAUDE.md` and stand above Hadi.

This repository is public: roles and not names here, and no customer names, item codes or real figures.

## The check before a merge

`hadi-gate` marks a pull request red while a gate of Hadi is open, and its own `merge` command refuses it. The merge button on GitHub still works, and deploys, until a ruleset on `main` requires the status check `hadi-gate` (Settings, Rules, Rulesets; source: GitHub Actions). A pull request from a copy of the repository (a fork) gets no result. `git fetch` before `new`, so that two sessions do not take one number. Its text: "The gates are kept by a program" in `skills/hadi/gates.md` of Hadi.

- Every change to the code belongs to a piece. A small one: `node .github/hadi-gate.mjs new "<name>" --way short`, then `start 6`, `pass 6`, `start 7`, `pass 7`, `start 8`, `pass 8`, each when it happens. Changes to Markdown and to `docs/` need none.
- An ask in `docs/asks.md` that lands in a small change is answered by its number in the notes of `pass 7` and of `pass 8`, each with what was done and seen: `A001: pressed Save twice, one row was written`. "Not seen" is refused, since a merge is a release here. In a planned piece `yes 6` takes the owner's own yes only.
- To go back from a broken version: `node .github/hadi-gate.mjs back <version>` on a branch from `main`, commit, `check`, merge. It needs no piece, leaves `docs/` as it is, and does not take the data back. When checks did not run and people are held up: `merge <number> --unchecked "<what is broken>"`, for going back alone. It never takes back the check itself: that needs `init` from the older Hadi and the owner's comment. A version from before 0.17.1 brings back `paths-ignore` for pull requests in `azure-deploy.yml`: take it out again, or `merge` refuses every pull request of Markdown alone.
- Before a merge: `node .github/hadi-gate.mjs check --pr <number>`. To merge: `node .github/hadi-gate.mjs merge <number>`; it refuses a version on which "Lint and test" did not run and pass, so that check runs on every pull request that is no draft, has no conflict and says no `[skip ci]`. When something may be merged and released without asking stands in `CLAUDE.md`; a green check alone is not enough.
- A merge to `main` goes straight to the factory. The road to a release here: `docs/release.md`.
- To renew the check: `init` from the newer Hadi, on a branch of its own, as a short piece with a `decide permission` that names `hadi-gate`. It waits for the owner's own comment.
- A `.sql` file that drops a table or a column, empties a table, holds `delete from` (inside a function too), or changes policies, roles or grants waits for the owner's own comment on the pull request.

## Decisions

| Date | Decided | Refused | Why |
|---|---|---|---|
| 2026-12-24 | The check before a merge is installed, asked for by the owner | Renewing the library or changing a page with it | The request was the check alone |
| 2026-12-24 | Assumed: no standing rule to pass a gate without the owner (`goOn` is false) | | The owner wants to see the plan of larger work and say yes once |
| 2026-12-24 | Assumed: the workflow runs on `pull_request` (`public` is true) | `pull_request_target` | GitHub blocks that event in public repositories by default since December 2026. A change under `.github/` could rewrite its own judge, so it is read by eye |
