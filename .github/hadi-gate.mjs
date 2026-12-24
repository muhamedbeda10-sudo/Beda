#!/usr/bin/env node
// The gates of the line, kept by a program: a change to the code does not pass while its record is short or a gate is open.
// It keeps the times by itself, so the line can be measured. The whole of it: "The gates, checked" in docs/integration.md.
//   init --owner <GitHub name>            puts the check into an application (.github/), with whose yes counts
//        --stop                           and a stop in Claude Code before the first file of code (.claude/settings.json)
//   new "<name>" --way new|existing|page|repair|short [--from L001] [--fault L002|none [--seen 2026-01-31]]
//   start <station> [--why "…"]           the clock starts; a station that was passed is a return, and says why
//   ask <station>                         the findings were shown, the owner is waited for
//   yes <station> --by owner|rule --says "…"   the yes of stations 1 to 5, and of the plan in 6
//   yes 6 … [--batch 2] [--later P003,P004]    the yes to the saved tasks of a batch; again when the list changes
//   skip <station> --why "…"              a part the owner did not choose
//   checklist [--batch 2]                 writes the checklist of the piece, docs/checks/L002.md, or adds the rows it lacks
//   task T006 [--no-code "…"] [--hidden "…"]   one task of a batch is built and reviewed, and may be merged; again when its code changed
//   pass <station> --note "…" [--back "…"]     stations 6 to 10; 9 names the version to go back to
//   decide <kind> "<what>"                delete, noway, permission, rule: waits for the owner's own comment; cost, calculation: or for agree
//   agree <decision> --says "…"           the owner's yes in the conversation, in their words: for cost and calculation only
//   withdraw <decision> --why "…"         takes back a decision that was refused or badly worded
//   renumber L002                         another number for a piece, when two branches took the same one
//   back <version>                        the code as it was in that version, the papers as they are now
//   check [--pr 12] [--base origin/main]  what is missing before a merge
//   merge <pull request>                  merges only when every check of that very version is green
//        --unchecked "…"                  a change that goes back, without waiting for checks that did not run
// Steps are about the one piece that is open, or the one named with --piece L002.
//   report                                time in each station, returns, faults in the first month after release
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  appendFileSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const LINE = "docs/line",
  SHEETS = "docs/checks",
  ROAD = "docs/release.md",
  ASKS = "docs/asks.md",
  CONFIG = ".github/hadi-gate.json",
  SELF = ".github/hadi-gate.mjs",
  FLOW = ".github/workflows/hadi-gate.yml",
  CLAUDE = ".claude/settings.json",
  GUARD = [CONFIG, SELF, FLOW];
export const STATIONS =
  ", the idea, the scope, the ground, the flow, the model, the build, the tests, the review, the release, the remarks".split(
    ", ",
  );
/** What waits for a yes whatever the standing rule says. */
const KINDS = {
  delete: "deleting data",
  noway: "a step with no way back",
  permission: "permissions",
  cost: "a new cost",
  calculation: "a change to a calculation",
  rule: "a change to a rule",
};
/** What a yes from the conversation opens too. It can be taken back, or is paid by the owner's own hand. */
const CHAT = ["cost", "calculation"];
const PLAN = [1, 2, 3, 4, 5],
  BUILD = [6, 7, 8];
/** The stations each way must pass before its change may be merged. */
const WAYS = { new: [...PLAN, ...BUILD], existing: [...PLAN, ...BUILD], repair: BUILD, page: BUILD, short: BUILD };
const planned = (way) => WAYS[way][0] === 1;
/** The ways whose yes in station 6 is a yes to saved tasks. */
const lists = (way) => planned(way) || way === "page";
const MINUTE = 6e4,
  DAY = 864e5;
const MONTH = 30 * DAY;
const PIECE = /^L\d{3,}$/,
  TASK = /^T\d{3,}$/;
/** The piece a file of the line is about. */
const idOf = (path) => path.match(/(?:^|\/)(L\d{3,})\.json$/)?.[1];

class Stop extends Error {}
const stop = (say) => {
  throw new Stop(say);
};
const hash = (text, size = 6) => createHash("sha256").update(text).digest("hex").slice(0, size);
const tidy = (text) =>
  String(text ?? "")
    .trim()
    .replace(/\s+/g, " ");
const named = (n) => `station ${n} (${STATIONS[n]})`;

// ---------------------------------------------------------------- the clock

/** Reads the log of a piece from its first line and says where it stands. A step that could not have happened stops it. */
export function replay(piece) {
  const s = {
    stack: [],
    said: {},
    reviews: 0,
    closed: {},
    agreed: false,
    sheet: null,
    list: null,
    batch: null,
    building: false,
    built: [],
    returns: [],
    tasks: [],
    decisions: [],
    byRule: 0,
    work: {},
    wait: {},
    waiting: false,
    released: null,
  };
  if (!PIECE.test(piece.piece ?? "")) stop("its number is not like L001");
  if (!WAYS[piece.way]) stop(`its way is not one of ${Object.keys(WAYS).join(", ")}`);
  if (!Array.isArray(piece.log)) stop("it has no log");
  if (typeof piece.name !== "string" || !piece.name.trim()) stop("it has no name");
  const now = () => s.stack.at(-1);
  let last = time(piece.opened, "opened");
  /** Code is written for a page or a model to look at, after the yes to the plan, and while tests and review find something. */
  const building = () => (now() === 6 ? s.agreed || !lists(piece.way) : now() > 3 && now() < 9);
  const spend = (t) => {
    if (building()) s.built.push([last, t]);
    if (now()) {
      const to = s.waiting ? s.wait : s.work;
      to[now()] = (to[now()] ?? 0) + t - last;
    }
    last = t;
  };
  const close = (n, how) => {
    if (now() !== n) stop(`${named(n)} is not the open one`);
    s.closed[n] = how;
    s.stack.pop();
    s.waiting = false;
  };
  const why = (e, key) => (typeof e[key] === "string" && e[key].trim() ? e[key] : stop(`"${key}" is empty`));
  piece.log.forEach((e, i) => {
    try {
      const n = e.station,
        t = time(e.at, "at");
      if (t < last) stop("its time is before the one above it");
      if (["start", "ask", "yes", "skip", "pass"].includes(e.do) && !(Number.isInteger(n) && n >= 1 && n <= 10))
        stop("the station is a number from 1 to 10");
      spend(t);
      if (e.do === "start") {
        if (s.stack.includes(n)) stop(`${named(n)} is open already`);
        const back = s.closed[n] || (now() && n < now());
        if (back) {
          why(e, "why");
          s.returns.push(n);
          // What was tested and reviewed before the way back is tested and reviewed again.
          for (const m of [7, 8, 9]) if (m > n) delete s.closed[m];
          s.stack = s.stack.filter((m) => m < 7 || m < n);
          delete s.closed[n];
        } else {
          if (now()) stop(`${named(now())} is open`);
          const open = WAYS[piece.way].find((m) => m < n && (m > 5 || !piece.from) && !s.closed[m]);
          if (open) stop(`${named(open)} comes before it`);
          if (n > 8 && !s.closed[8]) stop(`${named(8)} comes before it`);
        }
        s.stack.push(n);
        s.waiting = false;
      } else if (e.do === "ask") {
        if (now() !== n) stop(`${named(n)} is not the open one`);
        s.waiting = true;
      } else if (e.do === "yes") {
        if (n > 6) stop(`${named(n)} is closed with "pass"`);
        if (e.by !== "owner" && e.by !== "rule") stop('"by" is owner or rule');
        why(e, "says");
        if (e.by === "rule" && n === 6 && e.sheet >= 3 && piece.way !== "short")
          stop("the plan of large work gets the owner's own yes, also where a standing rule says to go on");
        if (e.by === "rule") s.byRule++;
        if (n < 6) close(n, e.by);
        else {
          if (now() !== 6) stop(`${named(6)} is not the open one`);
          if (e.tasks !== undefined) {
            if (!Array.isArray(e.tasks) || !e.tasks.length || e.tasks.some((no) => !TASK.test(no)))
              stop('"tasks" is a list such as T001, T002');
            s.list = e.tasks;
            s.batch = e.batch ?? null;
          }
          // The pages and views that were shown for this yes.
          if (e.views !== undefined && !Array.isArray(e.views)) stop('"views" is a list of names');
          s.views = e.views;
          if (e.sheet !== undefined && !(Number.isInteger(e.sheet) && e.sheet > 0)) stop('"sheet" counts from 1');
          s.sheet = e.sheet ?? 1;
          s.agreed = true;
          s.waiting = false;
        }
      } else if (e.do === "skip") {
        if (n > 5) stop(`${named(n)} is never left out`);
        if (piece.way === "new") stop("a new application leaves no station out");
        if (now() || s.closed[n]) stop(`${named(n)} cannot be left out now`);
        why(e, "why");
        s.closed[n] = "skipped";
      } else if (e.do === "task") {
        if (!TASK.test(e.task ?? "")) stop("a task is like T006");
        if (now() !== 6 || !s.agreed) stop("a task is done inside station 6, after the yes to its plan");
        const before = s.tasks.findLast((x) => x.task === e.task && x.mark === e.mark);
        // Said once more only to say what keeps it out of sight.
        if (before && e.hidden) before.hidden = why(e, "hidden");
        else s.tasks.push({ task: e.task, mark: why(e, "mark"), at: t, bare: e.instead, hidden: e.hidden });
      } else if (e.do === "pass") {
        if (n < 6) stop(`${named(n)} is closed with "yes"`);
        why(e, "note");
        if (n === 6 && piece.way !== "short" && !s.agreed) stop("the plan of station 6 has no yes");
        if (n === 8) s.reviews += !!why(e, "mark");
        if (n === 9) {
          why(e, "back");
          s.released ??= t;
        }
        // A note from before the third edition was not asked about the asks.
        s.said[n] = e.sheet >= 3 ? e.note : null;
        close(n, e.mark ?? "passed");
      } else if (e.do === "decide") {
        if (!KINDS[e.kind]) stop(`the kind is one of ${Object.keys(KINDS).join(", ")}`);
        if (e.id !== `${piece.piece}-D${s.decisions.length + 1}`) stop("the numbers of its decisions do not follow");
        s.decisions.push({ id: e.id, kind: e.kind, what: why(e, "what") });
      } else if (e.do === "withdraw" || e.do === "agree") {
        const d = s.decisions.find((x) => x.id === e.id && !x.withdrawn) ?? stop(`there is no decision ${e.id}`);
        if (e.do === "withdraw") d.withdrawn = !!why(e, "why");
        else if (CHAT.includes(d.kind)) d.says = why(e, "says");
        else
          stop(
            `${KINDS[d.kind]} needs the owner's own comment on GitHub: a yes from the conversation does not open it`,
          );
      } else stop(`"${e.do}" is no step`);
    } catch (error) {
      if (!(error instanceof Stop)) throw error;
      stop(`line ${i + 1} of its log: ${error.message}`);
    }
  });
  s.building = building();
  if (s.building) s.built.push([last, Infinity]);
  s.open = now() ?? null;
  s.last = last;
  return s;
}
const time = (text, name) => {
  const t = typeof text === "string" && /^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(text) ? Date.parse(text) : NaN;
  return Number.isNaN(t) ? stop(`"${name}" is no time`) : t;
};
/** What the owner writes to say yes: it carries a mark of the words, so that a decision that changes afterwards needs a new yes. */
export const token = (d) => `${d.id}-${hash(`${d.id} ${d.kind} ${d.what}`)}`;

// ---------------------------------------------------------------- git

const git = (root, args, more = {}) =>
  execFileSync("git", ["-C", root, ...args], {
    encoding: "utf8",
    maxBuffer: 2 ** 29,
    stdio: ["pipe", "pipe", "pipe"],
    ...more,
  });
const quiet = (f, otherwise = null) => {
  try {
    return f();
  } catch {
    return otherwise;
  }
};
const read = (root, ref, path) => quiet(() => git(root, ["show", `${ref}:${path}`]));
/** Many files of git by one process: the text of each name such as `main:docs/a.md`, or null. */
function texts(root, names) {
  if (!names.length) return [];
  const all = git(root, ["cat-file", "--batch"], { input: Buffer.from(`${names.join("\n")}\n`), encoding: "buffer" });
  let at = 0;
  return names.map(() => {
    const end = all.indexOf(10, at),
      size = all.toString("utf8", at, end).match(/ blob (\d+)$/)?.[1];
    at = end + 1;
    if (!size) return null;
    const text = all.toString("utf8", at, at + Number(size));
    at += Number(size) + 1;
    return text;
  });
}
/** The papers of a version, by path. */
function papers(root, ref) {
  const found = git(root, ["ls-tree", "-r", "-z", ref, "--", "docs"])
    .split("\0")
    .map((l) => l.match(/^\d+ blob ([0-9a-f]+)\t(.+\.(?:md|json))$/s))
    .filter(Boolean);
  // Versions that lie close share nearly all of their papers.
  const fresh = [...new Set(found.map((f) => f[1]))].filter((b) => !blobs.has(b));
  texts(root, fresh).forEach((text, i) => blobs.set(fresh[i], text));
  return new Map(found.map((f) => [f[2], blobs.get(f[1])]));
}
const blobs = new Map();
/** The code is all but the papers: `docs/`, the .md files, and what the settings of the main version name. A change cannot name its own. */
const CODE = [".", ":(exclude)docs", ":(exclude,glob)**/*.md"];
const codeOf = (root, base) => {
  const { papers = [] } = saved(read(root, base, CONFIG));
  return [...CODE, ...papers.map((p) => `:(exclude,glob)${p}`)];
};
/** A difference that reads the same on every computer, whatever is set there. */
const diff = (root, base, head, paths, args, more) =>
  git(
    root,
    [
      ...["core.quotePath=true", "diff.interHunkContext=0", "diff.suppressBlankEmpty=false"].flatMap((c) => ["-c", c]),
      "diff",
      ...["--no-renames", "--no-ext-diff", "--no-textconv", "--no-color", "--no-relative", "--ignore-submodules=none"],
      ...["--diff-algorithm=myers", "--indent-heuristic", "--src-prefix=a/", "--dst-prefix=b/", "-O/dev/null", "-a"],
      ...args,
      `${base}...${head}`,
      "--",
      ...paths,
    ],
    more,
  );
const changed = (root, base, head, paths = ["."]) =>
  diff(root, base, head, paths, ["--name-only", "-z"]).split("\0").filter(Boolean);
/** A mark of the change to the code: the lines and those beside them, without their numbers, so that a newer main version leaves it as it is. */
const codeMark = (root, base, head) =>
  hash(
    diff(root, base, head, codeOf(root, base), ["-U3"], { encoding: "latin1" })
      .split("\n")
      .filter((l) => !/^(?:@@|index )/.test(l))
      .join("\n"),
    12,
  );
/** The mark of a change that holds no code. */
const NOTHING = hash("", 12);
/** The lines a change puts into a file. */
const added = (root, base, head, path) =>
  diff(root, base, head, [`:(literal)${path}`], ["-U0"])
    .split("\n")
    .filter((l) => l.startsWith("+") && !l.startsWith("+++"))
    .map((l) => l.slice(1));

// ---------------------------------------------------------------- the check

const pieces = (docs) => {
  const all = {};
  for (const [path, text] of docs) {
    const id = path.startsWith(`${LINE}/`) && idOf(path);
    if (!id) continue;
    const p = (all[id] = { id, path });
    try {
      p.data = JSON.parse(text);
      p.state = replay(p.data);
      if (p.data.piece !== id) stop("its number is not the name of its file");
    } catch (e) {
      p.fault = e instanceof Stop ? e.message : "it cannot be read";
      delete p.state;
    }
  }
  return all;
};
/** The rows of the tables that start with a number such as R003, by that number. */
const rows = (text, letter) => {
  const all = new Map();
  for (const l of (text ?? "").split("\n")) {
    if (!new RegExp(`^\\s*\\|\\s*${letter}\\d+\\s*\\|`).test(l)) continue;
    const cells = l
      .trim()
      .replace(/^\||\|$/g, "")
      .split(/(?<!\\)\|/)
      .map(tidy);
    all.set(cells[0], [...(all.get(cells[0]) ?? []), cells]);
  }
  return all;
};
const YES =
    "agreed|approved|accepted|confirmed|متفق|[اإ]تفق(?:نا|وا)?|موافق|وافق(?:وا|نا)?|معتمد|[اإ]عتمد(?:ه|ها|وه|وها|ناه|ناها)?|الاعتماد|أقر(?:ه|ها|وه)?",
  PAST = "replaced|dropped|مستبدل|اتبدل|ملغي",
  /** Not agreed, in the words of the guide and in those people write. */
  OPEN = String.raw`proposed|undecided|rejected|tbd|to\s+be\s+(?:agreed|approved|decided|confirmed)|not\s+(?:yet\s+)?(?:agreed|approved|accepted|decided|confirmed)|مقترح|مرفوض|(?:لسه|لسة)\s+(?:ما\s*\S+|مش\s+\S+|م\S+ش(?!\p{L}))|(?:غير|مش)\s+(?:متفق|موافق|معتمد)|لم\s+\S+(?:\s+(?:الاتفاق|الاعتماد))?`,
  begins = (words, end = "") => new RegExp(`^(?:${words})${end}`, "iu"),
  GONE = begins(PAST),
  STANDS = begins(`${YES}|${PAST}`),
  ASSUMED = begins("assumed|مفترض|افتراض(?!ي)"),
  NOT_YET = begins(OPEN),
  /** Such a word and nothing beside it but a day, a number or the batch it waits for. */
  BARE = begins(OPEN, String.raw`(?:[\s\d.,،:;()/\-]|yet|batch|for|until|بعد|عليها|عليه|الدفعة|دفعة)*$`),
  /** The yes stands later in the cell: "proposed on Monday, agreed on Friday". Not "to be agreed", nor "never agreed". */
  AGREED = new RegExp(
    String.raw`(?<!\p{L}|\bnot\s+(?:yet\s+)?|\bnever\s+|\bbe\s+|(?:غير|مش|ما|لم)\s+(?:\S+\s+)?)و?(?:${YES})(?!\p{L})`,
    "iu",
  ),
  /** Beside "assumed" anything may stand, but not what sounds as if somebody said yes. */
  SAID = /(?<!\p{L})(?:yes|ok|okay|said|says|owner|قال|قالت|تمام|أيوه|ايوه|المالك)(?!\p{L})/iu;
/** The state stands last in a row and begins with its word: "assumed", "proposed", "not agreed yet", "agreed, 2026-01-02". */
const assumed = (cells) => ASSUMED.test(cells.at(-1)) || (NOT_YET.test(cells.at(-1)) && !AGREED.test(cells.at(-1)));
/**
 * Whether a rule may be written anew without a yes. Stricter than what may be built on: any word that is not known here
 * counts as agreed. That asks for a yes too many, and never for one too few.
 */
const free = (cells) =>
  BARE.test(cells.at(-1)) || (ASSUMED.test(cells.at(-1)) && !AGREED.test(cells.at(-1)) && !SAID.test(cells.at(-1)));
const gone = (cells) => assumed(cells) || GONE.test(cells.at(-1));
const rules = (docs) =>
  rows([...docs].flatMap(([f, text]) => (/^docs\/system(\.md|\/.+\.md)$/.test(f) ? [text] : [])).join("\n"), "R");

/** The tasks that have a file, by number: what stands in its head, and its parts by their names. */
const tasks = (docs) => {
  const all = new Map();
  for (const [file, text] of docs) {
    const no = file.match(/^docs\/tasks\/(T\d{3,})(?:-[^/]*)?\.md$/)?.[1];
    if (!no) continue;
    const [top, ...parts] = (text ?? "").split(/^## /m),
      field = (name) => top.match(new RegExp(`\\b${name}:([^.\\n]*)`, "i"))?.[1] ?? "";
    // The heading is the name and nothing longer, "Tests" is not "Test"; a word may follow on its line after a sign.
    const heads = new Map(
      parts.map((p) => {
        const [, name, rest] = p.match(/^([^\n:(–—-]*)([\s\S]*)$/);
        return [name.trim(), rest.replace(/^[:–—-]/, "").trim()];
      }),
    );
    all.set(no, {
      file,
      twin: all.get(no)?.file,
      top,
      part: (name) => heads.get(name) ?? "",
      done: /^State:\s*done\b/im.test(top),
      after: field("After").match(/\bT\d{3,}\b/g) ?? [],
      features: field("Feature").match(/\bP\d{3,}\b/g) ?? [],
      rules: field("Rules").match(/\bR\d{3,}\b/g) ?? [],
      batch: tidy(field("Batch")) || null,
    });
  }
  return all;
};
/** Why a task cannot be built and checked as it is written. A repair has a line in the record and no feature. */
const unfit = (t, features, way) => [
  ...(t.twin ? [`${t.twin} and ${t.file} have one number: give one of them the next free one`] : []),
  ...["Done when", "Test"].filter((name) => !t.part(name)).map((name) => `${t.file}: "${name}" is empty`),
  ...(/^(?:ok|سليم|تمام)(?![\p{L}\d])/iu.test(t.part("Checked by"))
    ? []
    : [`${t.file}: "Checked by" does not say ok: someone who did not write the task reads it before the yes`]),
  ...(lists(way) && features.size && !t.features.length
    ? [`${t.file} names no feature of docs/product.md, such as P001`]
    : []),
];
const listOf = (state) => [...new Set([...(state.list ?? []), ...told(state)])];
/** How far the checklist must be filled: with the yes to the plan, after the tests, after the review. */
const stageOf = (state) => (state.closed[8] ? 8 : state.closed[7] ? 7 : state.agreed ? 6 : 0);
const told = (state) => new Set(state.tasks.map((t) => t.task));
/** The tasks that are not this piece's to take, and those of them that are done. `own` are those it told, `old` is the main version. */
function elsewhere(all, id, own, old) {
  const taken = new Set(),
    done = new Set();
  for (const { id: other, state } of Object.values(all)) {
    if (other === id || !state) continue;
    for (const no of told(state)) done.add(no);
    for (const no of state.list ?? []) taken.add(no);
  }
  for (const [no, t] of old) if (t.done && !own.has(no) && !taken.has(no)) done.add(no);
  for (const no of done) taken.add(no);
  return { taken, done };
}
/** What is wrong with the way tasks were told, from the one at `from` on. */
function telling(state, files, done, from) {
  const faults = [];
  state.tasks.forEach((t, i) => {
    if (i < from) return;
    const above = state.tasks.slice(0, i),
      twin = t.mark !== NOTHING && !t.bare && above.find((o) => o.task !== t.task && o.mark === t.mark);
    if (twin)
      faults.push(
        `${twin.task} was told with this very change, and ${t.task} has none of its own: tell each task when it is built. One that brings no code says what it brought: --no-code "…"`,
      );
    for (const no of files.get(t.task)?.after ?? [])
      if (!done.has(no) && !above.some((o) => o.task === no))
        faults.push(`${t.task} comes after ${no}, which is not done`);
  });
  return faults;
}
/** The tasks of the batch that were never told: those that got the yes, and those written for it since. */
function left(state, files, taken) {
  const all = new Set(state.list ?? []),
    own = told(state);
  for (const [no, t] of files) if (state.batch && t.batch === state.batch && !taken.has(no)) all.add(no);
  const some = [...all].filter((no) => !own.has(no));
  return some.length
    ? [
        `of the batch, never told: ${some.join(", ")}. Build and tell each, or take it out of docs/tasks/ and say yes 6 again`,
      ]
    : [];
}

// ---------------------------------------------------------------- the checklist

const sheetOf = (id) => `${SHEETS}/${id}.md`;
/** The kinds of rows in their order: asks, features, rules, what someone added, places, drawings, what is looked at. */
const LINES = "APRECDS";
const sheetRows = (text) => rows(text, `[${LINES}]`);
/** The rows whose plan names other rows, one for each old function or thing that hung on what is gone. */
const LISTED = ["C10", "C11"];
/** What is looked at while the application runs. The whole of each line, and how: skills/hadi/checklist.md. */
const LOOKS = {
  S01: "No line above the work for the page's name or the search alone",
  S02: "The table to the foot of the window, its head and total in sight, no blank area",
  S03: "Enough rows in view",
  S04: "No page scrolls sideways",
  S05: "Columns and table made larger and smaller by hand, and kept",
  S06: "Nothing cut, covered or doubled",
  S07: "Nothing moves by itself",
  S08: "No frame in a frame, no empty column",
  S09: "The page tells its story, what costs most to miss first",
  S10: "In five seconds: what needs doing now, by someone who did not build it",
  S11: "What changes no decision is not in sight",
  S12: "A row that needs something says why, with its button",
  S13: "Each figure says what it counts, and is the same on every page",
  S14: "Details open beside the work",
  S15: "One form for one thing; not known is a dash",
  S16: "No abbreviation or code to explain, the words of the floor",
  S17: "One order in the bar of each page",
  S18: "Colours of the application's own style, a state with its sign and word",
  S19: "The main task from its beginning to its end, nothing typed twice, no more presses",
  S20: "The records and figures make sense",
  S21: "Going back returns to the same place",
  S22: "An action on many rows says how many, and asks where it cannot be undone",
  S23: "On a phone",
  S24: "Light and dark, each language, the longest words",
};
/** The line that who built it cannot answer. */
const FRESH_EYES = "S10";
/** The lines that came after the first edition of the checklist, each with the one that brought it. */
const SINCE = { C10: 2, C11: 2, ...Object.fromEntries(Object.keys(LOOKS).map((no) => [no, 3])) };
/**
 * The edition of now. It stands beside the yes to a plan, so that work on its way is held to what it was asked about. With
 * the third came what is looked at, the owner's own yes to each plan, and no page unseen where a merge goes straight out.
 */
const SHEET = 3;
/** What is opened and tried before it goes out by itself: the pages, and the pictures of them. */
const OPENED = ["C1", "D3"];
/** The row whose plan holds the pictures themselves: what is built is seen before the yes. */
const SHOTS = "D3";
/** The places every piece is asked about, the two drawings, and the pictures. */
const PLACES = {
  C1: "Pages: every page where the thing appears",
  C2: "Data: tables, old rows, what fills them",
  C3: "Work in the background, and links to other systems",
  C4: "Search and filters",
  C5: "Reports, print and export",
  C6: "Permissions, on the server",
  C7: "History of changes",
  C8: "Alerts and automatic steps",
  C9: "Figures and totals",
  C10: "Something old is built again: each of its functions and each correction the person made to it, a row (E) for each",
  C11: "Something is switched off: each thing that hung on it, a row (E) for each, and who does it from then on",
  D1: "The drawing of the parts, as they are now",
  D2: "The drawing of the tables, as they are now",
  [SHOTS]: "Pictures: every page and every view this piece builds or changes, each by its name",
  ...LOOKS,
};
const HEAD = ["No.", "Line", "In the plan", "Builder's proof", "Reviewer opened", "Coordinator"];
const [PLAN_BOX, BUILDER, REVIEWER, COORDINATOR] = [2, 3, 4, 5];
/** What stands in a box; a dash is none, and the sign of a table is written `\|` in it. */
const box = (cells, n) => (/^[-–—]?$/.test(cells?.[n] ?? "") ? "" : cells[n].replaceAll("\\|", "|"));
const reason = (word) => new RegExp(`^${word}:\\s*\\S.{4,}`, "i");
const NOT_NEEDED = reason("not needed"),
  NOT_SEEN = reason("not seen"),
  /** The same in other words: it has one form, so that nobody takes it for a proof. */
  UNSEEN =
    /^(?:not |un|never |could not be )(?:seen|tried|opened|tested|checked)\b|^(?:لم|ما|مش|غير|لسه|محدش)\s*(?:يتم|ي?ت?شاهد|ي?جرب|ي?ختبر|ير|نر|ات?شاف|ات?جرب|ات?فتح|ات?ختبر|شاف|شفت|جرب|فتح|مجرب|متجرب)/iu,
  TOLD = /^told:\s*\S/i,
  PUT_OFF = reason("(?:not needed|later|refused)");
/** What an ask lands in, by number; nothing when it was put off or refused, whatever its reason names. */
const landing = (cells) => (PUT_OFF.test(cells[3] ?? "") ? [] : (cells[3]?.match(/\b[LTP]\d{3,}\b/g) ?? []));
/** The lines the checklist of a piece must have: the asks that land in it or in the plan it comes from, its features and rules, the places. */
function linesOf({ piece, from }, docs, files, list) {
  const mine = list.map((no) => files.get(no)).filter(Boolean),
    features = new Set(mine.flatMap((t) => t.features)),
    own = new Set([piece, from, ...list, ...features]),
    lines = new Map(),
    take = (all, kept) => {
      for (const [no, [cells]] of all) if (kept(no, cells)) lines.set(no, cells[1]);
    };
  take(rows(docs.get(ASKS), "A"), (_, cells) => landing(cells).some((no) => own.has(no)));
  take(rows(docs.get("docs/product.md"), "P"), (no) => features.has(no));
  const used = new Set(mine.flatMap((t) => t.rules));
  take(rules(docs), (no) => used.has(no));
  for (const [no, line] of Object.entries(PLACES)) lines.set(no, line);
  return lines;
}
/** What a box names: in backticks, or as a link. */
const refsOf = (text) => [...text.matchAll(/`([^`]+)`|\]\(([^)\s]+)\)/g)].map((m) => m[1] ?? m[2]);
/** Why a box holds no proof that opens, or null. `open` gives the text of a file of the judged version, or null. A page that is `drawn` is a picture. */
export function dead(text, open, drawn) {
  const refs = refsOf(text),
    said = [...text.replace(/`[^`]*`/g, " ").matchAll(/["“]([^"“”]*)["”]/g)]
      .map((m) => tidy(m[1]))
      .filter((words) => words.length > 2),
    opened = [];
  let good = 0;
  for (const ref of refs) {
    if (/^https?:/.test(ref)) continue;
    const [, path, line] = ref.match(/^(.*?)(?::(\d+)(?:-\d+)?)?(?:#.*)?$/),
      file = /^\.\.?\//.test(path) ? join(SHEETS, path).replaceAll("\\", "/") : path;
    if (file.startsWith(`${SHEETS}/`) || file.startsWith(`${LINE}/`) || file === ASKS)
      return `${file} proves nothing about itself`;
    const found = open(file);
    if (found === null) return `${file} is not there`;
    if (line && Number(line) > found.split("\n").length) return `${file} has no line ${line}`;
    if (line || new RegExp(`\\.(?:${PICTURE})$`, "i").test(file) || (drawn && /\.html$/i.test(file))) good++;
    opened.push([file, said.length ? tidy(found) : ""]);
  }
  for (const words of said) {
    if (!opened.some(([, t]) => t.includes(words))) {
      if (opened.length) return `"${words}" does not stand in ${opened.map(([f]) => f).join(", ")}`;
    } else good++;
  }
  if (good) return null;
  return opened.length
    ? `it says which file and not where in it: a line (\`${opened[0][0]}:12\`) or its words in quotes`
    : "it names nothing that opens: a file with its line or its words, or a picture, in backticks";
}
/** Signs that turn the direction of the text, which nobody sees. */
const MARKS = /[\u200e\u200f\u061c\u202a-\u202e\u2066-\u2069]/g;
/** The pages and views of the row of pictures, each with its files: "Orders, by station `docs/shots/a.png`; …". */
export function shots(text) {
  const REF = /`([^`]+)`|!?\[([^\]]*)\]\(([^)\s]+)\)/g,
    clean = (t) => tidy(t.replace(MARKS, "").replace(/[*_]+/g, " ")).replace(/^[\s:،,.–—-]+|[\s:،,.–—-]+$/g, "");
  return text
    .split(/[;؛]|<br\s*\/?>/)
    .map((part) => {
      const refs = [...part.matchAll(REF)];
      return {
        name: clean(part.replace(REF, " ")) || clean(refs.map((m) => m[2] ?? "").join(" ")),
        files: refs.map((m) => m[1] ?? m[3]),
      };
    })
    .filter((s) => s.name || s.files.length);
}
/** Why the row of pictures does not show each page and view, or null. `names` got the yes, `was` are the pictures of the plan. */
function unshown(text, open, names, was = []) {
  const all = shots(text),
    same = (a) => (b) => b.name.toLowerCase() === a.toLowerCase(),
    lost = names.filter((n) => !all.some(same(n)));
  if (lost.length) return `the yes was given to ${lost.map((n) => `"${n}"`).join(", ")} and it is not here`;
  if (!all.length) return "it names no page or view";
  for (const [i, { name, files }] of all.entries()) {
    if (!name) return `${files[0]} does not say which page or view it shows`;
    if (files.length !== 1)
      return `"${name}" has ${files.length ? "more than one picture" : "no picture"}: each page and view has its own, with ; between them, such as Orders, by station \`docs/shots/orders.png\`; Orders, late ones \`docs/shots/late.png\``;
    const why = dead(`\`${files[0]}\``, open, true);
    if (why) return `"${name}": ${why}`;
    if (all.findIndex(same(name)) < i) return `"${name}" stands there twice: each page and view has a name of its own`;
    if (all.findIndex((o) => o.files[0] === files[0]) < i)
      return `${files[0]} stands for more than one page or view: each has its own picture`;
    const planned = was.find(same(name))?.files[0];
    if (planned && open(planned) === open(files[0]))
      return `"${name}" is the picture of the plan: show the page as it became`;
  }
  return null;
}
const PICTURE = "png|jpe?g|webp|gif|svg|pdf";
/** `dead` for some of what a box names. Quotes beside a picture say what is seen on it, and stand in no file. */
const none = (text, refs, open) =>
  dead(text, open, true) && dead(refs.map((ref) => `\`${ref}\``).join(" "), open, true);
const SAY_UNSEEN = 'it says in other words that nobody saw it: write "not seen: why"',
  /** Without the small signs over Arabic letters. */
  bare = (text) => text.replace(/[\u064b-\u0652\u0640]/g, "");
/** Why a box does not say what was seen, or null: a picture or a place that opens, or a measure in words. */
function unseen(text, open) {
  const refs = refsOf(text).filter((ref) => /^[^:]*[\p{L}\p{N}_-]\.[a-z]\w*(?::\d+(?:-\d+)?)?$/iu.test(ref));
  if (refs.length) return none(text, refs, open);
  if (UNSEEN.test(bare(text))) return SAY_UNSEEN;
  return /[\d٠-٩]/.test(text) && text.split(/\s+/).length > 2
    ? null
    : "it says neither what was measured, such as 8 rows at 1280×720, nor which picture shows it";
}
/** Why a box does not show that somebody tried an ask, or null: a picture, or its row in the sheet of tests. */
function untried(text, open) {
  const refs = refsOf(text).filter((ref) =>
      new RegExp(`\\.(?:${PICTURE})$|(?:^|/)docs/tests\\.md(?::|$)`, "i").test(ref),
    ),
    quoted = text.match(/["“][^"“”]*["”]/g) ?? [],
    named = refs.map((ref) => `\`${ref}\``);
  return refs.length && !none([...named, ...quoted].join(" "), refs, open)
    ? null
    : 'nobody opened it: a picture, or the row of docs/tests.md "in quotes" that says what was done and seen';
}
/** What a version of the repository opens. */
const opener = (root, ref, docs) => {
  const known = new Map(docs);
  return (path) => {
    if (!known.has(path)) known.set(path, texts(root, [`${ref}:${path}`])[0]);
    return known.get(path);
  };
};
/** Whether the yes to a plan was given to this line. A row that someone wrote under its number is their own, and counts. */
const askedOf = (state, no, cells) => (SINCE[no] ?? 1) <= state.sheet || (!!cells && cells[1] !== PLACES[no]);
/** What the checklist of a piece lacks, as far as the piece has come, and what is said of it. */
function lacking({ data, state }, { docs, files, others, open, out }) {
  const { piece: id, way } = data,
    list = listOf(state),
    stage = stageOf(state),
    path = sheetOf(id),
    known = new Set([...files.keys(), ...others, ...rows(docs.get("docs/product.md"), "P").keys()]),
    faults = [],
    notes = [];
  if (!docs.get(ASKS)?.trim()) faults.push(`${ASKS} is missing: each thing the owner asked for is a row in it`);
  for (const [no, all] of rows(docs.get(ASKS), "A")) {
    if (all.length > 1) faults.push(`${ASKS} has ${no} more than once: each ask has a number of its own`);
    for (const cells of all) {
      const to = landing(cells),
        lost = to.filter((x) => !known.has(x));
      if (lost.length) faults.push(`${ASKS}: ${no} lands in ${lost.join(", ")}, which is nowhere`);
      else if (!to.length && !PUT_OFF.test(cells[3] ?? ""))
        faults.push(
          `${ASKS}: ${no} lands nowhere: name its feature, task or piece, or say "later: why" or "refused: why"`,
        );
    }
  }
  if (!docs.get(path)?.trim()) return { faults: [...faults, `${path} is missing: write it with checklist`], notes };
  const sheet = sheetRows(docs.get(path));
  const later = Object.keys(SINCE).filter((no) => !askedOf(state, no, sheet.get(no)?.[0])),
    looks = looksAt(state, sheet),
    without = [...linesOf(data, docs, files, list).keys()].filter(
      (no) => !sheet.has(no) && !later.includes(no) && (looks || no[0] !== "S"),
    ),
    // What the third edition asks for and older plans were not told.
    strict = state.sheet >= 3;
  if (later.length)
    notes.push(
      `${id}: its yes was given by an older check that had no ${[...new Set(later.map((no) => (LOOKS[no] ? "S01 to S24" : no)))].join(" and ")}: nobody was asked about them`,
    );
  if (without.length) faults.push(`${path} has no row for ${without.join(", ")}: checklist adds them`);
  for (const [no, all] of sheet) {
    if (later.includes(no) || (no[0] === "S" && !looks)) continue;
    const [cells] = all,
      say = (n, why) => why && faults.push(`${path}, ${no}, "${HEAD[n]}": ${why}`),
      plan = box(cells, PLAN_BOX),
      built = box(cells, BUILDER),
      review = box(cells, REVIEWER),
      answer = box(cells, COORDINATOR);
    if (all.length > 1) faults.push(`${path} has ${no} more than once`);
    const lands = plan.match(/\bT\d{3,}\b/g) ?? [],
      off = NOT_NEEDED.test(plan);
    const pictures = no === SHOTS && (!off || state.views?.length > 0);
    if (no[0] === "S" && !off) {
      // Nothing is planned about it: it holds for every page.
    } else if (!plan) say(PLAN_BOX, "empty");
    else if (pictures) say(PLAN_BOX, unshown(plan, open, state.views ?? []));
    else if (LISTED.includes(no) && state.sheet >= SINCE[no] && !off) {
      // Those between the first and the last count too: "E001 to E012" hides none that has no row.
      const own = (plan.match(/\bE\d{3,}\b/g) ?? []).map((x) => Number(x.slice(1))),
        last = Math.max(...own);
      let at = Math.min(...own);
      const row = () => `E${String(at).padStart(3, "0")}`;
      while (at <= last && sheet.has(row())) at++;
      if (!own.length) say(PLAN_BOX, 'names no row such as E001, and is no "not needed: why"');
      else if (at <= last) say(PLAN_BOX, `${row()} has no row in the sheet`);
    } else if (!off && lists(way) && !lands.length) say(PLAN_BOX, 'names no task, and is no "not needed: why"');
    else if (lands.some((x) => !files.has(x)))
      say(PLAN_BOX, `${lands.filter((x) => !files.has(x)).join(", ")} is nowhere`);
    if (stage < 7) continue;
    const spared = !pictures && (off || NOT_NEEDED.test(built)),
      flaw = (n, text) => {
        if (!text) return "empty";
        if (NOT_SEEN.test(text))
          return out && strict && (OPENED.includes(no) || /[AS]/.test(no[0]))
            ? "what goes out by itself is opened and tried first"
            : null;
        if (no[0] === "S") return unseen(text, open);
        if (pictures && n === BUILDER) {
          const shown = shots(plan);
          return unshown(text, open, state.views ?? shown.map((s) => s.name), shown);
        }
        return dead(text, open, no === SHOTS) ?? (no[0] === "A" && strict ? untried(text, open) : null);
      },
      proof = (n, text) => say(n, flaw(n, text));
    if (!spared && !(no === FRESH_EYES && !built)) proof(BUILDER, built);
    if (stage < 8) continue;
    if (!off && !(spared && NOT_NEEDED.test(review))) proof(REVIEWER, review);
    const blind = [built, review].filter((x) => NOT_SEEN.test(x));
    if (blind.length) notes.push(`For the owner, not seen. ${id}, ${no} (${cells[1]}): ${blind.join("; ")}`);
    // An ask, what nobody saw, and since C10 an own row that is left out: the owner is told.
    if ((no[0] === "A" || blind.length || (no[0] === "E" && spared && state.sheet >= SINCE.C10)) && !TOLD.test(answer))
      proof(COORDINATOR, NOT_SEEN.test(answer) ? "" : answer);
  }
  if (![...sheet.keys()].some((no) => no[0] === "A"))
    notes.push(`${id}: no ask of the owner in ${ASKS} lands in it, so nothing shows who wanted it`);
  return { faults, notes };
}
/** Whether a piece changes a page: one that changes none has nothing to look at. */
const looksAt = (state, sheet) => !NOT_NEEDED.test(box(sheet.get(SHOTS)?.[0], PLAN_BOX)) || state.views?.length > 0;
/** Who filled which box shows in the commits: a box of the reviewer or the coordinator comes after what it is about, by itself. */
function hands(root, from, head, { piece, was = [] }, state) {
  // A piece that got another number has the first part of its history under the old one.
  const path = sheetOf(piece),
    paths = [path, ...was.map(sheetOf).reverse()],
    commits = git(root, ["log", "--reverse", "--topo-order", "--format=%H %at %P", `${from}..${head}`, "--", ...paths])
      .split("\n")
      .filter(Boolean)
      .map((l) => l.trim().split(" "));
  if (!commits.length) return { faults: [], notes: [] };
  const names = [...new Set(commits.flatMap(([name, , ...parents]) => [name, ...parents]))],
    found = texts(
      root,
      names.flatMap((name) => paths.map((p) => `${name}:${p}`)),
    ),
    sheets = new Map(
      names.map((name, i) => [
        name,
        sheetRows(found.slice(i * paths.length, (i + 1) * paths.length).find((t) => t !== null)),
      ]),
    ),
    faults = new Set(),
    quick = new Set();
  const last = sheets.get(commits.at(-1)[0]),
    looks = looksAt(state, last);
  for (const [no, [cells]] of last) {
    if (!askedOf(state, no, cells) || (no[0] === "S" && !looks)) continue;
    /** The commit a box got what it holds in, one that differs from all it came from; -1 is before this change. */
    const since = (n) => {
      const at = (name) => box(sheets.get(name).get(no)?.[0], n);
      return commits.findLastIndex(([name, , ...parents]) => parents.every((p) => at(p) !== at(name)));
    };
    const when = (n) => (box(cells, n) ? since(n) : null),
      proved = Math.max(when(BUILDER) ?? -1, since(PLAN_BOX)),
      reviewed = when(REVIEWER),
      answered = when(COORDINATOR);
    const follows = (n, at, about) => {
      if (at === null) return;
      if (at < about) {
        // Work that was sent back is reviewed again at station 8 and not before.
        if (stageOf(state) === 8)
          faults.add(`${path}, ${no}: what "${HEAD[n]}" is about was changed after it: it is opened again`);
      } else if (at === about && at >= 0)
        faults.add(
          `${path}, ${no}: "${HEAD[n]}" was committed together with what it is about: each fills their own column, in a commit of their own`,
        );
      else if (about >= 0 && commits[at][1] - commits[about][1] < 60) quick.add(no);
    };
    follows(REVIEWER, reviewed, proved);
    // What the reviewer could not see is told after they said so.
    follows(COORDINATOR, answered, NOT_SEEN.test(box(cells, REVIEWER)) ? Math.max(proved, reviewed) : proved);
    if (reviewed !== null && reviewed === answered && reviewed >= 0)
      faults.add(`${path}, ${no}: the reviewer's and the coordinator's boxes were committed together`);
  }
  return {
    faults: [...faults],
    notes: quick.size ? [`${path}: ${[...quick].join(", ")} was opened within a minute of the box it is about`] : [],
  };
}
/**
 * What stands against the checklist of a piece, here and before a merge alike. `was` is its state on the main version.
 * A plan that got its yes before there were checklists goes on without one, and what was reviewed and merged is not
 * judged again when its release is written: its proofs may have moved since.
 */
function walked(root, { data, state }, was, papers) {
  const { docs, before, from, head, squashed } = papers,
    path = sheetOf(data.piece);
  if (
    !stageOf(state) ||
    (was?.agreed && !docs.has(path) && !before.has(path)) ||
    (was?.closed[8] && was.closed[8] === state.closed[8])
  )
    return { faults: [], notes: [] };
  if (data.way === "short") return replied({ data, state }, papers);
  const all = [lacking({ data, state }, papers)];
  if (from && !squashed) all.push(hands(root, from, head, data, state));
  return { faults: all.flatMap((r) => r.faults), notes: all.flatMap((r) => r.notes) };
}
/** What the note of a station says about an ask: the words after its number, up to the next one. */
const answers = (note, no) =>
  note.match(new RegExp(`\\b${no}\\b([\\s\\S]*?)(?=\\bA\\d{3,}\\b|$)`))?.[1].replace(/^[\s:،,.–—-]+/, "") ?? "";
/** The asks that land in a piece. */
const asked = (docs, id) =>
  [...rows(docs.get(ASKS), "A")].filter(([, all]) => all.some((c) => landing(c).includes(id))).map(([no]) => no);
/** A short change has no sheet: the asks that land in it are answered by their number, by who built it and by who reviewed it. */
function replied({ data: { piece: id }, state }, { docs, out }) {
  const faults = [],
    notes = [],
    mine = asked(docs, id);
  // A note from before the third edition was not asked about them.
  for (const n of [7, 8].filter((n) => state.closed[n] && state.said[n]))
    for (const no of mine) {
      const said = answers(state.said[n], no),
        say = (why) => faults.push(`${no} of ${ASKS} lands in ${id}, and the note of pass ${n} ${why}`);
      if (NOT_SEEN.test(said)) {
        if (out) say("says that it was not seen: what goes out by itself is opened and tried first");
        else notes.push(`For the owner, not seen. ${id}, ${no}: ${said}`);
      } else if (UNSEEN.test(bare(said))) say(SAY_UNSEEN);
      else if ((said.match(/[\p{L}\p{N}]+/gu) ?? []).length < 3)
        say(`does not say what was done and seen, such as "${no}: pressed Save twice, one row was written"`);
      else if (n === 8 && said === answers(state.said[7] ?? "", no))
        notes.push(`${id}, ${no}: the reviewer's words are those of the builder`);
    }
  if (state.closed[8] && !mine.length)
    notes.push(`${id}: no ask of the owner in ${ASKS} lands in it, so nothing shows who wanted it`);
  return { faults, notes };
}
/** The checklist as it is written: into one that is there only rows go that are not there, each in its place. */
function written({ piece, name }, was, lines) {
  const row = (cells) => `| ${HEAD.map((_, i) => cells[i] ?? "").join(" | ")} |`,
    order = (no) => LINES.indexOf(no[0]) * 1e6 + Number(no.slice(1)),
    head = `# Checklist of ${piece}: ${name}

Each fills only their own column, in a commit of their own. A proof opens: \`path:line\`, \`path\` with its "words" in quotes, or a picture. Never "done". What is left out says \`not needed: why\`. What could not be looked at says \`not seen: why\`, and the coordinator tells the owner: \`told: what they answered\`. The coordinator fills the asks (A), an own row (E) that is not needed, and what was not seen. Stations, tasks and tests are checked by their own files.
`,
    out = (was ?? head).trimEnd().split("\n"),
    ruled = (l) => /^\s*\|[\s|:-]+$/.test(l),
    numbered = (l) => sheetRows(l).keys().next().value;
  if (!out.some(ruled)) out.push("", row(HEAD), row(HEAD.map(() => "---")));
  for (const [no, line] of lines) {
    const before = out.findLastIndex((l) => numbered(l) && order(numbered(l)) < order(no));
    out.splice((before < 0 ? out.findIndex(ruled) : before) + 1, 0, row([no, line]));
  }
  return `${out.join("\n")}\n`;
}

/** What an SQL text deletes or allows, each in the words the decision must hold. */
export function sql(text) {
  // Notes are taken out; a sign of a note inside quotes is none.
  const bare = text
    .replaceAll("\0", "")
    .replace(/('(?:[^']|'')*'|"[^"]*")|--[^\n]*|\/\*[\s\S]*?\*\//g, (_, kept) => kept ?? " ");
  const found = [],
    say = (kind, words) => found.push({ kind, words: plainWords(words) });
  const NAMES = String.raw`((?:only\s+)?[^\s,(]+(?:\s*,\s*[^\s,(]+)*)`;
  for (const part of bare.split(";")) {
    const table = part.match(/\balter\s+table\s+(?:if\s+exists\s+)?(?:only\s+)?([^\s(]+)/i)?.[1];
    if (table) {
      // The word column may be left out.
      for (const [, column, name] of part.matchAll(/\bdrop\s+(column\s+)?(?:if\s+exists\s+)?([^\s,(]+)/gi))
        if (
          column ||
          !/^(?:constraint|default|not|identity|expression|index|key|primary|foreign|check|trigger|rule)$/i.test(name)
        )
          say("delete", `drop column ${table}.${name}`);
    } else
      for (const [, kind, names] of part.matchAll(
        new RegExp(
          String.raw`\bdrop\s+(materialized\s+view|foreign\s+table|owned\s+by|\w+)\s+(?:if\s+exists\s+)?${NAMES}`,
          "gi",
        ),
      ))
        if (/^(?:policy|role|user|group)$/i.test(kind)) say("permission", `drop ${kind} ${names}`);
        else if (
          !/^(?:index|constraint|trigger|function|procedure|view|rule)$/i.test(kind) ||
          /\bcascade\b/i.test(part)
        )
          say("delete", `drop ${kind} ${names}`);
    for (const [, what, names] of part.matchAll(
      new RegExp(String.raw`\b(truncate(?:\s+table)?|delete\s+from)\s+${NAMES}`, "gi"),
    ))
      say("delete", `${what} ${names}`);
    for (const [words] of part.matchAll(
      /\b(?:(?:create|alter)\s+(?:policy|role|user|group)\s+(?:"[^"]*"|\S+)|security\s+definer|owner\s+to\s+\S+|grant\s[^;]+?\sto\s+\S+|revoke\s[^;]+?\sfrom\s+\S+)/gi,
    ))
      say("permission", words);
    const level = part.match(/\b(?:enable|disable|(?:no\s+)?force)\s+row\s+level\s+security\b/i)?.[0];
    if (level) say("permission", `${level} ${table ?? ""}`);
  }
  return found;
}
const plainWords = (text) => tidy(text.replace(/["`]/g, "")).toLowerCase();

const rowText = (all) => all.map((c) => c.slice(1, 3).join(", ")).join("; ");
const stateOf = (all) =>
  all
    .map((c) =>
      c
        .at(-1)
        .split(/[\s,،]/)[0]
        .toLowerCase(),
    )
    .join(" ");
/** The figures of a text in one notation and order: no numbers of rules, no days. */
const figures = (text) =>
  text
    .replace(/[٠-٩]/g, (d) => "٠١٢٣٤٥٦٧٨٩".indexOf(d))
    .replace(/[۰-۹]/g, (d) => "۰۱۲۳۴۵۶۷۸۹".indexOf(d))
    .replace(/٫/g, ".")
    .replace(/\b[A-Z]\d{3,}\b|\b\d{4}-\d\d(?:-\d\d)?\b|(?<=\d)[,٬](?=\d{3})/g, "")
    .match(/\d+(?:\.\d+)?/g)
    ?.map(Number)
    .sort((a, b) => a - b)
    .join(" ") ?? "";
/** A calculation shows in its figures: a rule that has none, or whose figures stay, is another kind of rule. */
const figuresChanged = (was, is) => !!figures(was) && !!figures(is) && figures(was) !== figures(is);
/** The kinds of decision that cover what the check found. */
const covers = ({ kind, figures }) =>
  kind !== "rule" ? [kind] : ["rule", "permission", ...(figures ? ["calculation"] : [])];

/** What of the five kinds a change shows by itself, each with the words its decision must hold. The rest is told by who makes it. */
function seen(root, base, head, was, is) {
  const found = [];
  const say = (kind, where, words, more) => found.push({ kind, where, words: plainWords(words), ...more });
  const installed = read(root, base, CONFIG) !== null;
  for (const f of changed(root, base, head)) {
    if (GUARD.includes(f)) installed && say("permission", `${f}: the check itself is changed`, "hadi-gate");
    else if (
      f.startsWith(".github/workflows/") &&
      added(root, base, head, f).some((l) => /write-all|(?:statuses|checks)["']?\s*:\s*["']?write|hadi-gate/.test(l))
    )
      say("permission", `${f}: it could write the result of a check`, f);
    // A file that says how to go back takes things away by nature.
    if (/\.sql$/i.test(f) && !/(?:\.|(?:^|\/))down\.sql$/i.test(f))
      for (const { kind, words } of sql(added(root, base, head, f).join("\n")))
        say(kind, `${f}: ${words}`, words, { file: f });
  }
  // Of a rule that was agreed the words count and the first word of its state, not its date.
  const reads = (all) =>
    JSON.stringify((all ?? []).map((c) => [...c.slice(0, -1), c.at(-1).split(/[\s,،]/)[0], free(c)]));
  const now = rules(is);
  for (const [no, old] of rules(was)) {
    if (old.every(free) || reads(now.get(no)) === reads(old)) continue;
    const then = now.get(no);
    const stood = old.every((c) => STANDS.test(c.at(-1)))
      ? "was agreed"
      : `counts as agreed, since its state "${old.map((c) => c.at(-1)).join(", ")}" is not one of assumed, proposed and not agreed, with a day at most,`;
    say("rule", `${no} ${stood} and ${then ? "reads differently" : "is gone from docs/system.md"}`, no, {
      no,
      figures: !!then && stateOf(then) === stateOf(old) && figuresChanged(rowText(old), rowText(then)),
      change: `${no} said "${rowText(old)}" and says "${then ? rowText(then) : "nothing"}"`,
    });
  }
  return found;
}
/** What the record of a piece lacks, by the stations it has passed. `fresh` are the tasks told in this change. */
function record(docs, files, state, closed, way, fresh) {
  const faults = [],
    text = (f) => docs.get(f)?.trim() ?? "",
    done = (n) => closed[n] && closed[n] !== "skipped";
  const needs = (f, why) => {
    if (!text(f)) faults.push(`${f} is missing or empty: ${why}`);
  };
  needs("docs/hadi.md", "the record of the application");
  const features = rows(text("docs/product.md"), "P"),
    known = rules(docs);
  if (done(2)) {
    if (!features.size) faults.push("docs/product.md has no feature with a number such as P001");
    for (const [no, all] of features)
      if (all.some((cells) => !cells[4])) faults.push(`docs/product.md: ${no} has no "done when"`);
  }
  if (done(3) && !known.size) faults.push("docs/system.md has no rule with a number such as R001");
  if (done(4)) needs("docs/design.md", "the pages and their stories");
  if (done(7) && way !== "short") needs("docs/tests.md", "what was run and what was seen");
  for (const no of told(state)) {
    const t = files.get(no);
    if (!t) {
      faults.push(`docs/tasks/${no}-….md is missing`);
      continue;
    }
    if (!t.done) faults.push(`${t.file}: its state is not "done"`);
    if (fresh.has(no)) {
      faults.push(...unfit(t, features, way));
      for (const name of ["Built", "Review"]) if (!t.part(name)) faults.push(`${t.file}: "${name}" is empty`);
    }
    for (const [no] of t.top.matchAll(/\b[RP]\d{3,}\b/g)) {
      const row = (no[0] === "R" ? known : features).get(no);
      if (!row) faults.push(`${t.file} stands on ${no}, which is written nowhere`);
      else if (row.some(assumed))
        faults.push(
          `${t.file} stands on ${no}, which is only assumed or proposed ("${row.find(assumed).at(-1)}"). Ask for the yes, and let its state begin with "agreed"`,
        );
    }
  }
  return faults;
}
/** What keeps a piece from letting this change to the code through. */
function hold(all, id, was, mark) {
  const { data, state: s } = all[id],
    up = data.from && all[data.from];
  if (data.from && !up?.state) return [`it comes from ${data.from}, which is not there or cannot be read`];
  const faults = [];
  for (const n of PLAN) {
    const again = s.stack.includes(n) || up?.state.stack.includes(n);
    if (again || (planned(data.way) && !s.closed[n] && !up?.state.closed[n]))
      faults.push(`${named(n)}${up ? ` of ${data.from}` : ""} is open`);
  }
  if (data.way !== "short" && !s.agreed) faults.push("the plan of station 6 has no yes");
  else if (lists(data.way) && !s.list && !was?.agreed)
    faults.push("the plan of station 6 names no task: cut the batch into tasks, then say yes 6 once more");
  if (faults.length) return faults;
  // Only the tasks of a batch go in one by one. A page and a repair are merged when they were tested and reviewed.
  const task = planned(data.way) && s.tasks.length > (was?.tasks.length ?? 0) && s.tasks.at(-1);
  if (s.closed[8] && s.reviews <= (was?.reviews ?? 0))
    return [
      'its review was for what is on the main version already, or was taken back there: start 8 --why "…", then pass 8',
    ];
  if (s.closed[8] ? s.closed[8] === mark : task && task.mark === mark) return [];
  if (s.closed[8]) return ['the code was changed after its review: review it again, start 8 --why "…", then pass 8'];
  if (task) return [`the code was changed after its review: review it again, then say task ${task.task} once more`];
  return BUILD.filter((n) => !s.closed[n]).map((n) => `${named(n)} is open`);
}
/** What is not refused, since it cannot be put right honestly any more, and is said so that nobody takes the record for more than it is. */
function odd(p, was) {
  const s = p.state,
    notes = [],
    quick = rushed(s).filter((n) => !was?.state?.closed[n]);
  if (quick.length)
    notes.push(
      `${p.id}: station${quick.length > 1 ? "s" : ""} ${quick.join(", ")} show${quick.length > 1 ? "" : "s"} less than a minute of work. It was told afterwards, so its time says nothing and its record was not kept while working`,
    );
  const fresh = s.tasks.slice(was?.state?.tasks.length ?? 0),
    burst = fresh.filter((t, i) =>
      [fresh[i - 1], fresh[i + 1]].some((o) => o && o.task !== t.task && Math.abs(o.at - t.at) < MINUTE),
    );
  if (burst.length)
    notes.push(`${p.id}: ${[...new Set(burst.map((t) => t.task))].join(", ")} were told within a minute of each other`);
  for (const t of fresh)
    if (t.bare || t.mark === NOTHING) notes.push(`${p.id}: ${t.task} brought no code${t.bare ? `: ${t.bare}` : ""}`);
  const extra = [...told({ tasks: fresh })].filter((no) => s.list && !s.list.includes(no));
  if (extra.length)
    notes.push(`${p.id}: ${extra.join(", ")} came after the yes and is not in the list it was given to`);
  return notes;
}
/** More files of code than a small change has. */
const LARGE = 20;
/** The stations that were passed with less than a minute of work: they were told when all was done. */
const rushed = (s) => PLAN.concat(BUILD).filter((n) => s.closed[n] && n in s.work && s.work[n] < MINUTE);
/** The code that was committed while no piece of this change had a station open for it. git keeps whole seconds. */
function early(root, from, head, pieces, paths) {
  const spans = pieces.flatMap((p) => p.state.built),
    commits = git(root, ["log", "--no-merges", "--format=%h %at", `${from}..${head}`, "--", ...paths]);
  return commits
    .split("\n")
    .filter(Boolean)
    .map((l) => l.split(" "))
    .filter(([, at]) => !spans.some(([a, b]) => at * 1000 + 999 >= a && at * 1000 <= b))
    .map(([name]) => name);
}
/**
 * The earlier main version whose files `head` brings back unchanged, or null. A version that main went back from does not
 * count: it was broken, and takes the whole road again.
 */
function earlier(root, base, head, paths) {
  const raw = (...args) =>
    git(root, ["-c", "log.showRoot=true", ...args, "--raw", "--no-abbrev", "--no-renames", "--", ...paths]);
  /** What each file is on both sides of a change. */
  const files = (text) =>
    [...text.matchAll(/^:(\d+) (\d+) (\w+) (\w+) \w+\t(.*)$/gm)].map(([, m, n, was, is, f]) => [
      f,
      `${m} ${was}`,
      `${n} ${is}`,
    ]);
  const change = files(raw("diff", "--no-ext-diff", base, head));
  if (!change.length) return null;
  /** A version is the sum of the files that differ in it from the one of now. */
  const print = (f, is) => BigInt(`0x${hash(`${f}\0${is}`, 32)}`),
    now = new Map(),
    then = new Map(),
    past = [],
    last = new Map();
  let sum = 0n;
  // From the newest back.
  for (const block of raw("log", "--first-parent", "-m", "-n", "500", "--format=%x01%h", base).split("\x01").slice(1)) {
    last.set(sum, past.length);
    past.push([block.split("\n", 1)[0], sum]);
    for (const [f, was, is] of files(block)) {
      if (!now.has(f)) now.set(f, is);
      for (const x of [then.get(f) ?? is, was]) if (x !== now.get(f)) sum ^= print(f, x);
      then.set(f, was);
    }
  }
  const wanted = change.reduce((all, [f, , is]) => all ^ print(f, is), 0n);
  for (let at = 0; at < past.length; at++) {
    // It came with that change, and stood until the one after it.
    if (past[at][1] === wanted) {
      const until = `${past[at - 1][0]}^1`,
        same = quiet(() => git(root, ["diff", "--quiet", "--no-ext-diff", until, head, "--", ...paths])) !== null;
      return same ? { at: past[at][0].slice(0, 7), until } : null;
    }
    // The same once more further back: what lies between was left.
    at = last.get(past[at][1]);
  }
  return null;
}
/** Whether a change goes back, to where, and whether with all its papers. The gates themselves stay as they are now. */
function goesBack(root, base, head, paths) {
  const rest = GUARD.map((f) => `:(exclude)${f}`);
  // A branch that is only behind goes nowhere: what its merge gives is neither the one version nor the other.
  if (quiet(() => git(root, ["merge-base", "--is-ancestor", base, head])) === null) return null;
  if (changed(root, base, head).some((f) => GUARD.includes(f))) return null;
  const back = earlier(root, base, head, [...paths, ...rest]);
  if (!back) return null;
  // Papers of the application beside docs/ may be read while it runs: they stay as they are, or go back too.
  const other = changed(root, base, head, [...rest, ":(exclude)docs/", "."]),
    code = new Set(changed(root, base, head, paths)),
    beside = other.filter(
      (f) =>
        !code.has(f) &&
        quiet(() => git(root, ["diff", "--quiet", "--no-ext-diff", back.until, head, "--", f])) === null,
    );
  return { ...back, beside, whole: !!earlier(root, base, head, [".", ...rest]) };
}
/** The commands and the check leave the papers where they are; the button of GitHub takes the record back too. */
const wentBack = (root, base, head, { at }) => [
  `the code goes back to ${at}, which was the main version before. The data does not go back with it`,
  ...(changed(root, base, head, [LINE, SHEETS, ASKS]).length
    ? [
        `the record of what is taken back goes with it. Bring it in again afterwards, so that its fault can be counted: git checkout ${git(root, ["rev-parse", "--short", base]).trim()} -- docs`,
      ]
    : []),
  // What stood in that version is not judged again, and is said: the data may not be what it was then.
  ...seen(root, base, head, new Map(), new Map()).map(({ where }) => `${where}. It stood so in that version`),
];
/** The logs that the main version had once and has no more, as they were then. */
const dropped = (root, base) =>
  git(root, ["log", "--first-parent", "-m", "--diff-filter=D", "--name-only", "--format=%x01%H", base, "--", LINE])
    .split("\x01")
    .slice(1)
    .flatMap((block) => {
      const [gone, ...files] = block.split("\n").filter(Boolean);
      return Object.values(pieces(new Map(files.map((f) => [f, read(root, `${gone}^1`, f) ?? ""]))));
    });
/**
 * Every reason why `head` may not go into `base`. `config` is the one of the main version, never the one of the change.
 * `wrong` holds those that more work on the piece does not close by itself, `open` the others. `squashed` says that the
 * commits of the change are not there any more, `joins` where work is joined before it goes to a live branch: code may
 * lie there before its piece, and nobody else answers for it.
 */
function check(root, base, head, config, { squashed, joins } = {}) {
  const from = git(root, ["merge-base", base, head]).trim();
  const before = papers(root, from),
    after = papers(root, head);
  const paths = codeOf(root, base),
    back = goesBack(root, base, head, paths);
  // All of it is as it was once: nothing is judged that stood there before, and no log is missed.
  const notes = back ? wentBack(root, base, head, back) : [];
  if (back?.whole) return { wrong: [], open: [], notes, decisions: [], code: 0, moved: [], back };
  const wrong = [],
    faults = [],
    was = pieces(before),
    is = pieces(after),
    touched = changed(root, base, head, paths),
    code = back ? [] : touched,
    decisions = [],
    moved = [];
  // A review is for one time. What the main version knows of a piece, or once knew under whatever number, was used there.
  const current = pieces(papers(root, base)),
    fresh = Object.values(is).filter((p) => p.state && !was[p.id]),
    gone = fresh.length ? dropped(root, base) : [],
    used = {};
  for (const p of Object.values(is).filter((p) => p.state)) {
    const same = (q) => q?.state && q.data.opened === p.data.opened,
      old = gone.find(same);
    used[p.id] = (Object.values(current).find(same) ?? old ?? was[p.id])?.state;
    if (!old || was[p.id]) continue;
    if (old.id === p.id) was[p.id] = old;
    else
      wrong.push(
        `${p.path} is ${old.id}, which the main version had: bring it in again under that number and go on with it`,
      );
  }
  // Going back takes away what came after that version, and nothing older.
  const then = back ? papers(root, back.until) : null,
    excused = (path) => then && (after.get(path) ?? null) === (then.get(path) ?? null);
  for (const p of Object.values(was))
    if (!is[p.id] && p.state && !excused(p.path)) wrong.push(`${p.path} was taken away: the log of a piece stays`);
  // What was asked, and what was looked at, is not made to vanish.
  for (const [f, text] of before) {
    if (f !== ASKS && !f.startsWith(`${SHEETS}/`)) continue;
    const kept = sheetRows(after.get(f)),
      older = then && sheetRows(then.get(f)),
      lost = [...sheetRows(text).keys()].filter((no) => !kept.has(no) && (!older || older.has(no)));
    if (lost.length) wrong.push(`${f}: ${lost.join(", ")} was taken away. A row stays, and says why it is not needed`);
  }
  for (const p of Object.values(is)) {
    const old = was[p.id];
    if (p.fault) {
      wrong.push(`${p.path}: ${p.fault}`);
      continue;
    }
    if (old?.state) {
      const steps = old.data.log.length;
      if (JSON.stringify({ ...p.data, log: p.data.log.slice(0, steps) }) !== JSON.stringify(old.data)) {
        if (!excused(p.path)) wrong.push(`${p.path}: what was written before is changed. A log is only added to`);
        continue;
      }
      if (p.data.log.length === steps) continue;
    }
    if (p.state.last > Date.now() + 5 * MINUTE) wrong.push(`${p.path}: a time in it has not come yet`);
    moved.push(p.id);
    decisions.push(...p.state.decisions.slice(old?.state?.decisions.length ?? 0).filter((d) => !d.withdrawn));
    if (p.state.byRule > (old?.state?.byRule ?? 0) && !config.goOn)
      wrong.push(`${p.id}: a gate was passed by the standing rule, and ${CONFIG} does not say that the owner has one`);
    notes.push(...odd(p, old));
  }
  // Other branches went on meanwhile: a piece this change does not touch is as the main version has it now.
  for (const p of Object.values(current)) if (!moved.includes(p.id)) is[p.id] = p;
  let through;
  if (code.length) {
    const mark = codeMark(root, base, head),
      held = moved.map((id) => [id, hold(is, id, used[id], mark)]);
    through = held.find(([, why]) => !why.length)?.[0];
    // Between two stations and on the way back a piece still speaks for its code; one that is reviewed, only for its own.
    const speaks = ({ id, state: s }) =>
      s && (s.building || (s.closed[8] ? moved.includes(id) : s.agreed || s.closed[6]));
    const alone = !Object.values(is).some(speaks),
      // It would go back, had the main version not gone on with papers: that is one step away, and people may be waiting.
      behind = alone && !back && !changed(root, from, base, paths).length && goesBack(root, from, head, paths);
    if (behind)
      faults.push(
        `the code goes back to ${behind.at}, and the main version went on meanwhile: merge it in here and it passes as a going back`,
      );
    else if (alone)
      (joins && quiet(() => !changed(root, joins, head, paths).length) ? faults : wrong).push(
        `${code.length} files of code are changed and no piece in ${LINE}/ is open for building: open one, or go on with the one it belongs to, up to the yes to its plan`,
      );
    else if (!moved.length)
      faults.push(
        `${code.length} files of code are changed and no piece in ${LINE}/ says so: go on with the one it belongs to`,
      );
    if (through && config.mergeReleases && !is[through].state.closed[8]) {
      const fresh = is[through].state.tasks.slice(was[through]?.state?.tasks.length ?? 0);
      for (const [no, hidden] of new Map(fresh.map((t) => [t.task, t.hidden])))
        if (hidden)
          notes.push(`${through}: ${no} goes out before its batch was tested as a whole, out of sight: ${hidden}`);
        else if (is[through].state.sheet < 3)
          notes.push(`${through}: ${no} reaches the people before its batch was tested and reviewed as a whole`);
        else
          faults.push(
            `${through}: ${no} would reach the people before its batch was tested and reviewed as a whole. Merge the batch once, after pass 8, or say what keeps it out of sight: task ${no} --hidden "…"`,
          );
    }
    if (!through) for (const [id, why] of held) faults.push(...why.map((w) => `${id}: ${w}`));
    // The tasks of a batch are merged one by one; the batch as a whole is still tested and reviewed before the next one.
    else if (planned(is[through].data.way))
      for (const q of Object.values(is))
        if (q.id !== through && q.state?.tasks.length && !q.state.closed[8])
          faults.push(`${q.id} has tasks in use and was not tested and reviewed as a whole: finish it first`);
  }
  const files = tasks(after),
    old = tasks(before),
    walk = { docs: after, files, others: new Set(Object.keys(is)), open: opener(root, head, after) },
    sheets = { ...walk, before, from, head, squashed, out: releases(config) };
  // What was repaired or taken back on the live branch alone would be mixed in here with nobody having tried it so.
  const ahead = config.main ? changed(root, head, base, paths) : [];
  if (ahead.length)
    faults.push(
      `${config.main} holds changes to the code that are not here (${ahead.slice(0, 3).join(", ")}${ahead.length > 3 ? ", …" : ""}): merge it in first, and try what comes of it`,
    );
  // A live branch of its own gets whole pieces only. A plan without its yes to the build brings no code and waits for nothing.
  if (config.main)
    for (const id of moved) {
      const { state: s } = is[id];
      if (!s.closed[8] && (s.agreed || s.closed[6] || s.tasks.length || s.stack.includes(6)))
        faults.push(`${id} is not finished: what goes to ${config.main} was tested and reviewed as a whole`);
    }
  for (const id of moved) {
    const { data, state } = is[id],
      { taken, done } = elsewhere(is, id, told(state), old),
      first = was[id]?.state?.tasks.length ?? 0;
    faults.push(...telling(state, files, done, first).map((f) => `${id}: ${f}`));
    const sheet = walked(root, is[id], was[id]?.state, sheets);
    faults.push(...sheet.faults);
    notes.push(...sheet.notes);
    if (id !== through && !(state.closed[8] && !was[id]?.state?.closed[8])) continue;
    const closed = { ...is[data.from]?.state?.closed, ...state.closed };
    if (state.closed[6]) faults.push(...left(state, files, taken).map((f) => `${id}: ${f}`));
    faults.push(
      ...record(after, files, state, closed, data.way, told({ tasks: state.tasks.slice(first) })).map(
        (f) => `${id}: ${f}`,
      ),
    );
  }
  // One yes covers the whole change to the check, so what it switches is said each time.
  const [had, has] = [from, head].map((ref) => quiet(() => saved(read(root, ref, CONFIG)), {}));
  for (const key of new Set([...Object.keys(had), ...Object.keys(has)])) {
    const [a, b] = [had, has].map((c) => JSON.stringify(c[key]) ?? "not said");
    if (Object.keys(had).length && a !== b) notes.push(`${CONFIG}: "${key}" was ${a} and is ${b}`);
  }
  if (releases(config) && !config.checks && !has.checks) notes.push(`"merge" refuses until it is said ${CHECKS}`);
  // What stood there before was agreed then. A file that is no code was not compared.
  const undone = new Set(back ? touched : []),
    there = then && rules(then),
    stands = rules(after);
  for (const f of seen(root, from, head, before, after)) {
    if (undone.has(f.file)) continue;
    if (there && f.no && JSON.stringify(stands.get(f.no)) === JSON.stringify(there.get(f.no))) continue;
    const by = decisions.find((d) => covers(f).includes(d.kind) && ` ${plainWords(d.what)} `.match(bounded(f.words)));
    if (by?.kind === "calculation") notes.push(`${f.change}: ${by.id} calls it a calculation`);
    if (by) continue;
    const others = covers(f).slice(1);
    faults.push(
      `${f.where}. This is ${KINDS[f.kind]}: say decide ${f.kind} "…"${others.length ? ` (or ${others.join(", ")}, whichever it is)` : ""} with the words "${f.words}" in it, and ask for the owner's yes`,
    );
  }
  if (through && is[through].data.way === "short" && code.length > LARGE)
    notes.push(
      `${through} is a short change of ${code.length} files of code. Large work has a plan with the owner's yes: say why this one had none`,
    );
  const loose =
    code.length && !squashed
      ? early(
          root,
          from,
          head,
          moved.map((id) => is[id]),
          paths,
        )
      : [];
  if (loose.length)
    notes.push(
      `${loose.length} commit${loose.length > 1 ? "s" : ""} of code ${loose.length > 1 ? "were" : "was"} made while no station was open for building (${loose.slice(0, 5).join(", ")}${loose.length > 5 ? ", …" : ""}): the code came before the yes to its plan, or after the review`,
    );
  return { wrong: [...new Set(wrong)], open: [...new Set(faults)], notes, decisions, code: code.length, moved, back };
}
/** The words as they are and not as a part of longer ones: "drop table part" is not in "drop table parts". */
const bounded = (words) => new RegExp(`(?<![\\w.-])${words.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w-]|\\.\\w)`);

// ---------------------------------------------------------------- the owner's yes

const NO =
  /^[^\p{L}\d]*(?:رفض|مرفوض|[أا]رفض|لا|مش موافق|غير موافق|refuse|refused|reject|rejected|no|not)(?![\p{L}\d])/iu;
/**
 * The decisions the owner said yes to. Claude's work on GitHub carries the owner's name too, with the application it came
 * through beside it, so a comment counts only when it was written by hand. One that was edited does not count: others may edit it.
 */
export function yeses(comments, decisions, owners) {
  const mine = owners.map((o) => o.toLowerCase()),
    answers = new Map(),
    notes = [];
  let refused = false;
  const time = (c) => c.submitted_at ?? c.created_at ?? "";
  for (const c of [...comments].sort((a, b) => (time(a) < time(b) ? -1 : time(a) > time(b) ? 1 : 0))) {
    const owner = mine.includes(c.user?.login?.toLowerCase());
    for (const raw of (c.body ?? "").replace(MARKS, "").split("\n")) {
      const code = raw
        .trim()
        .match(/^(?:موافق|موافقة|approve|approved|yes)[\s:]+(L\d+-D\d+(?:-[0-9a-f]{6})?)[.\s]*$/i)?.[1]
        .toLowerCase();
      if (code) {
        const d = decisions.find((x) => token(x).toLowerCase() === code);
        if (!d) continue;
        const bad = !owner
          ? `it is from ${c.user?.login}, who is not named in ${CONFIG}`
          : c.performed_via_github_app !== null
            ? `it came through the application "${c.performed_via_github_app?.slug ?? "unknown"}" and not from the owner's hand`
            : c.created_at !== c.updated_at
              ? "it was edited: the yes is written again as a new comment"
              : null;
        if (bad) notes.push(`A yes to ${d.id} does not count: ${bad}`);
        else answers.set(d.id, true);
        continue;
      }
      // A yes has one form. A no has any: what the owner wrote by hand about a decision holds a yes from the conversation back.
      const no = NO.test(raw),
        ids = raw.match(/L\d+-D\d+/gi) ?? [];
      if (!owner || !(no || (ids.length && !c.performed_via_github_app))) continue;
      const about = ids.map((id) => decisions.find((x) => x.id.toLowerCase() === id.toLowerCase()));
      // It names none, or one that was withdrawn or renumbered since.
      if (!about.length || about.includes(undefined)) refused = true;
      for (const d of about) if (d && (no || d.says)) answers.set(d.id, false);
    }
  }
  for (const d of decisions) {
    if (!d.says || answers.has(d.id)) continue;
    if (refused) {
      notes.push(
        `${d.id} waits for the owner's own comment: the owner wrote a no on the pull request that names no decision of now`,
      );
      continue;
    }
    answers.set(d.id, true);
    notes.push(
      `${d.id} (${KINDS[d.kind]}: ${d.what}) stands on a yes from the conversation, as Claude wrote it down: "${d.says}". The check cannot know that the owner said it. If it was not said, the owner answers on the pull request: refuse ${token(d)}`,
    );
  }
  for (const [id, yes] of answers) if (!yes) notes.push(`The owner wrote about ${id} by hand, and it is no yes`);
  return { waiting: decisions.filter((d) => answers.get(d.id) !== true), notes };
}

// ---------------------------------------------------------------- GitHub

async function api(root, method, path, body) {
  // Outside GitHub Actions `gh` asks: it knows how one is signed in there, and the way out through a proxy.
  if (!process.env.GITHUB_ACTIONS) {
    const args = ["api", "-X", method, path.slice(1), ...(body ? ["--input", "-"] : [])];
    try {
      return JSON.parse(
        execFileSync("gh", args, {
          cwd: root,
          encoding: "utf8",
          input: body && JSON.stringify(body),
          maxBuffer: 2 ** 28,
          stdio: ["pipe", "pipe", "pipe"],
        }) || "null",
      );
    } catch (e) {
      stop(`GitHub did not answer ${method} ${path}: ${(e.stderr || e.message).trim().split("\n")[0]}`);
    }
  }
  const r = await fetch(`${process.env.GITHUB_API_URL || "https://api.github.com"}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${process.env.GITHUB_TOKEN}`,
      accept: "application/vnd.github+json",
      "user-agent": "hadi-gate",
    },
    body: body && JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  });
  if (!r.ok) stop(`GitHub answered ${r.status} to ${method} ${path}`);
  return r.status === 204 ? null : r.json();
}
async function pages(root, path, pick = (x) => x) {
  const all = [];
  for (let page = 1; ; page++) {
    const some = pick(await api(root, "GET", `${path}${path.includes("?") ? "&" : "?"}per_page=100&page=${page}`));
    all.push(...some);
    if (some.length < 100) return all;
  }
}
const repo = (root) => {
  const name =
    process.env.GITHUB_REPOSITORY ||
    quiet(() => git(root, ["remote", "get-url", "origin"]).trim())?.match(/([^/:]+\/[^/]+?)(?:\.git)?\/?$/)?.[1];
  return name && /^[\w.-]+\/[\w.-]+$/.test(name)
    ? name
    : stop("the repository on GitHub is not known: set GITHUB_REPOSITORY");
};
const sha = (text) => (/^[0-9a-f]{40,64}$/.test(text ?? "") ? text : stop("GitHub gave no version"));

// ---------------------------------------------------------------- the measure

const span = (ms) => {
  const m = Math.round(ms / MINUTE);
  if (m < 60) return `${m}m`;
  if (m < 48 * 60) return `${Math.floor(m / 60)}h ${m % 60}m`;
  return `${Math.floor(m / 1440)}d ${Math.floor((m % 1440) / 60)}h`;
};
const middle = (all) => {
  const a = [...all].sort((x, y) => x - y),
    h = a.length >> 1;
  return a.length % 2 ? a[h] : (a[h - 1] + a[h]) / 2;
};
/** Where each merge goes straight out: when the first merge that brought code of a piece reached the main version. */
function merges(root, ref) {
  const at = [];
  for (const block of git(root, [
    ...["log", "--first-parent", "-m", "--reverse", "--name-only", "--format=%x01%H %ct", ref, "--", LINE],
  ]).split("\x01")) {
    const [head, ...files] = block.split("\n");
    const [commit, seconds] = head.split(" ");
    for (const path of files)
      if (idOf(path)) at.push({ id: idOf(path), name: `${commit}:${path}`, time: Number(seconds) * 1000 });
  }
  const text = texts(
      root,
      at.map((a) => a.name),
    ),
    first = {};
  at.forEach(({ id, time: t }, i) => {
    if (first[id]) return;
    const then = quiet(() => replay(JSON.parse(text[i])));
    if (then?.closed[8] || then?.tasks.length) first[id] = t;
  });
  return first;
}
/** `ref` is the version told about, `live` where the merges are that went out. */
export function report(root, ref, config, clock = Date.now(), live = ref) {
  const all = Object.values(pieces(papers(root, ref))).filter((p) => p.state),
    gone = releases(config) ? merges(root, live) : {};
  if (!all.length) return "Nothing has gone through the line yet.";
  const faults = all
    .filter((p) => p.data.fault)
    .map((p) => ({
      of: p.data.fault,
      // A day alone is taken to its end, so that a fault of the day of the release counts.
      at: p.data.seen ? Date.parse(p.data.seen) + DAY - 1 : Date.parse(p.data.opened),
    }));
  const lines = [
    "| Piece | Way | Time in each station (waiting for the owner) | Returns | Released | Faults in its first 30 days |",
    "|---|---|---|---|---|---|",
  ];
  for (const p of all) {
    const { work, wait, returns } = p.state,
      out = p.state.released ?? gone[p.id];
    const times = STATIONS.map((_, n) => n)
      .filter((n) => n in work || n in wait)
      .map((n) => `${n}: ${span(work[n] ?? 0)}${wait[n] ? ` (+${span(wait[n])})` : ""}`);
    const n = out && faults.filter((f) => f.of === p.id && f.at >= out && f.at < out + MONTH).length;
    lines.push(
      `| ${p.id} ${tidy(p.data.name).replaceAll("|", "/")} | ${p.data.way} | ${times.join(", ") || "not started"} | ${
        returns.length ? `${returns.length} (to ${returns.join(", ")})` : 0
      } | ${out ? new Date(out).toISOString().slice(0, 10) : "not yet"} | ${
        !out ? "" : clock < out + MONTH ? `${n} so far, day ${Math.max(1, Math.ceil((clock - out) / DAY))} of 30` : n
      } |`,
    );
  }
  const quick = new Map(all.map((p) => [p.id, rushed(p.state)])),
    late = [...quick].filter(([, n]) => n.length);
  lines.push("", "| Station | Pieces | Middle time | Middle wait | Returns to it |", "|---|---|---|---|---|");
  for (let n = 1; n <= 10; n++) {
    const in_ = all.filter((p) => n in p.state.work || n in p.state.wait);
    if (!in_.length) continue;
    const kept = in_.filter((p) => !quick.get(p.id).includes(n));
    const mid = (of) => (kept.length ? span(middle(kept.map((p) => p.state[of][n] ?? 0))) : "not known");
    const back = all.reduce((sum, p) => sum + p.state.returns.filter((to) => to === n).length, 0);
    lines.push(`| ${n} ${STATIONS[n]} | ${in_.length} | ${mid("work")} | ${mid("wait")} | ${back} |`);
  }
  const loose = faults.filter((f) => f.of === "none").length;
  if (loose) lines.push("", `Faults that belong to no piece of the line: ${loose}.`);
  if (late.length)
    lines.push(
      "",
      `Told when all was done, so not in the middle times: ${late.map(([id, n]) => `${id} (${n.join(", ")})`).join(", ")}.`,
    );
  lines.push("", "The times are of the clock, nights included, from the start of a station to its end.");
  return lines.join("\n");
}

// ---------------------------------------------------------------- the commands

/** The workflow looks for this word: a check from before 0.12.0 takes every push for one to the main version. */
const PUSHES = "judges-every-push";
const FLOW_TEXT = (
  event,
  is,
) => `# Written by hadi-gate init. Hadi's gates, judged by the copy of the check on the main version:
# a change cannot judge itself, and nothing of it is run, only read.
name: hadi-gate
on:
  ${event}: { types: [opened, reopened, synchronize, edited, ready_for_review] }
  issue_comment: { types: [created, edited, deleted] }
  push: { branches: ["**"] }
concurrency: { group: "hadi-gate-\${{ github.event.pull_request.number || github.event.issue.number || (github.ref_name == ${is} && github.sha) || github.ref }}", cancel-in-progress: true }
permissions: { contents: read, issues: read, pull-requests: read, statuses: write }
jobs:
  gate:
    if: github.event_name != 'issue_comment' || github.event.issue.pull_request
    runs-on: ubuntu-latest
    timeout-minutes: 5
    steps:
      - uses: actions/checkout@v4
        with: { ref: "\${{ ${is} }}", fetch-depth: 0 }
      - if: github.event_name != 'push' || github.ref_name == ${is}
        # The request that brings the check in runs this too, with --public or --main, before the main version ever held it.
        run: |
          had="$(git log -1 --full-history --format=%h -- ${SELF})" || exit 1
          if [ "$GITHUB_EVENT_NAME" != push ] && [ -z "$had" ]; then
            echo "The main version has no gates yet: they work from the merge of the change that brings them in."
          else
            node ${SELF} ci
          fi
        env: { GITHUB_TOKEN: "\${{ github.token }}" }
      # The branch that brings the check in, or renews it, is looked at once the main version knows how.
      - if: github.event_name == 'push' && github.ref_name != ${is}
        run: "! grep -qs ${PUSHES} ${SELF} || node ${SELF} ci"
`;
const exists = (root, ref) => quiet(() => git(root, ["rev-parse", "--verify", "-q", ref])) !== null;
/** Asked once: no step moves a branch between two questions. */
const kept = (find) => {
  const known = new Map();
  return (root) => known.get(root) ?? known.set(root, find(root)).get(root);
};
/** Where work is joined: the default branch. It is the main version too, unless the settings name another one that is live. */
const joined = kept(
  (root) =>
    quiet(() => git(root, ["symbolic-ref", "--short", "refs/remotes/origin/HEAD"]).trim()) ??
    ["origin/main", "origin/master", "main", "master"].find((b) => exists(root, b)) ??
    stop("the main version is not known: say it with --base"),
);
/** What is judged against, by the settings in use: a change that names another main version is reviewed as it is judged. */
const main = kept((root) => {
  const live = saved(read(root, joined(root), CONFIG) ?? here(root, CONFIG)).main;
  return live
    ? ([`origin/${live}`, live].find((b) => exists(root, b)) ??
        stop(`${CONFIG} says that ${live} is the main version, and it is not here: fetch it`))
    : joined(root);
});
const parsed = (text, name) => quiet(() => JSON.parse(text)) ?? stop(`${name} cannot be read`);
const settings = (text) => {
  const c = parsed(text ?? stop(`${CONFIG} is not there: run init`), CONFIG);
  if (!Array.isArray(c.owners) || !c.owners.length || c.owners.some((o) => typeof o !== "string"))
    stop(`${CONFIG} names no owner`);
  if (c.main !== undefined && !BRANCH.test(c.main)) stop(`${CONFIG}: "main" is the name of a branch`);
  if (c.papers !== undefined && !(Array.isArray(c.papers) && c.papers.every((p) => PAPER.test(p))))
    stop(`${CONFIG}: "papers" are files such as decisions/log.csv or decisions/*.csv: a folder or a name first`);
  if (c.checks !== undefined && !(Array.isArray(c.checks) && c.checks.every((n) => typeof n === "string" && n.trim())))
    stop(`${CONFIG}: "checks" are names of checks as GitHub shows them`);
  if (c.checks?.some((n) => [RUN, RESULT].includes(n)))
    stop(`${CONFIG}: "checks" names the gates themselves. Name the application's own: its tests, its build`);
  return c;
};
/** The run of this check in the workflow, and the result it writes. */
const [RUN, RESULT] = ["gate", "hadi-gate"],
  CHECKS =
    'which checks must have run on the version that is merged, init --checks "tests, build" by the name of the job alone, or --checks no where the application has none';
/** The settings in use here. A change that takes the check out has none: it goes by those of the main version to its end. */
const own = (root) => settings(here(root, CONFIG) ?? read(root, main(root), CONFIG));
/** The settings, or none where there is no file yet. */
const saved = (text) => (text === null ? {} : settings(text));
const BRANCH = /^(?!.*\.\.)\w[\w./-]*$/,
  /** It begins with a folder or a name, so that none takes files of every folder, nor the gates. The owner's yes to it is the rest. */
  PAPER = /^(?!.*\.\.)[\p{L}\d_][\p{L}\d_./ *-]*\.\w+$/u;
/** Each merge into the main version goes straight to the people who use it. */
const releases = (config) => !!(config.main || config.mergeReleases);
/** A file of the working folder, or null. */
const here = (root, path) => quiet(() => readFileSync(join(root, path), "utf8"));
const write = (root, path, text) => {
  mkdirSync(resolve(root, path, ".."), { recursive: true });
  writeFileSync(join(root, path), text);
};
const save = (root, data) => write(root, `${LINE}/${data.piece}.json`, `${JSON.stringify(data, null, 2)}\n`);

/** Words of the command, and its options. */
function words(argv) {
  const plain = [],
    options = {};
  for (let i = 0; i < argv.length; i++) {
    if (!argv[i].startsWith("--")) plain.push(argv[i]);
    else {
      const [, name, value] = argv[i].match(/^--([\w-]+)(?:=(.*))?$/s) ?? stop(`${argv[i]} is no option`);
      const next = argv[i + 1];
      options[name] = value ?? (next !== undefined && !next.startsWith("--") ? argv[++i] : true);
    }
  }
  return { plain, options };
}
const KNOWN = {
  init: "owner go-on merge-releases public main papers checks stop",
  new: "way from fault seen",
  start: "why piece",
  ask: "piece",
  yes: "by says piece batch later",
  skip: "why piece",
  checklist: "piece batch",
  task: "piece base no-code hidden",
  pass: "note back piece base",
  decide: "piece",
  agree: "says piece",
  withdraw: "why piece",
  renumber: "",
  back: "",
  check: "base pr",
  merge: "unchecked",
  report: "",
  ci: "",
  hook: "",
};
/** An option as it was given; without `otherwise` it has to be there. */
const need = (options, name, otherwise) => {
  const v = typeof options[name] === "string" && tidy(options[name]);
  if (v) return v;
  return options[name] === undefined && otherwise !== undefined ? otherwise : stop(`--${name} is missing`);
};

function init(root, options) {
  const text = here(root, CONFIG),
    had = text === null ? null : settings(text);
  const owners = options.owner ? need(options, "owner").split(/[\s,]+/) : had?.owners;
  if (!owners) stop("--owner is missing: the GitHub name whose yes counts");
  if (owners.some((o) => !/^[a-z\d][\w-]{0,38}$/i.test(o))) stop("--owner is a GitHub name, or several with commas");
  const on = (name, was) => (options[name] === undefined ? !!was : options[name] !== "no");
  /** An option as it was, as it is said now, or `none` after a "no". */
  const kept = (name, was, none, split = (v) => v) =>
    options[name] === undefined ? was : options[name] === "no" ? none : split(need(options, name));
  const live = kept("main", had?.main),
    named = kept("papers", had?.papers, undefined, (v) => v.split(/\s*,\s*/)),
    // "no" says that there are none: that is an answer too. A comma in the brackets of a name does not divide.
    checks = kept("checks", had?.checks, [], (v) => v.split(/,(?![^(]*\))/).map((c) => c.trim())),
    branch =
      live ?? (quiet(() => joined(root)) ?? git(root, ["branch", "--show-current"]).trim()).replace(/^origin\//, "");
  const config = {
    owners,
    goOn: on("go-on", had?.goOn),
    mergeReleases: on("merge-releases", had?.mergeReleases),
    public: on("public", had?.public),
    ...(live && { main: live }),
    ...(named && { papers: named }),
    ...(checks && { checks }),
  };
  const all = `${JSON.stringify(config, null, 2)}\n`;
  settings(all);
  write(root, CONFIG, all);
  const self = fileURLToPath(import.meta.url);
  if (resolve(self) !== resolve(root, SELF)) copyFileSync(self, join(root, SELF));
  write(
    root,
    FLOW,
    FLOW_TEXT(
      config.public ? "pull_request" : "pull_request_target",
      live ? `'${live}'` : "github.event.repository.default_branch",
    ),
  );
  if (on("stop")) stopper(root);
  return [
    `Written: ${GUARD.join(", ")}${on("stop") ? `, and the stop before code in ${CLAUDE}` : ""}.`,
    `It works from the merge of this into ${branch} on. A change to one of the three afterwards goes the short way and waits for the owner's yes.`,
    `The refusal is a lock only when the repository's rules ask for the check "hadi-gate" from GitHub Actions. Where the plan has no such rule for a private repository, merge with "node ${SELF} merge <number>" and in no other way.`,
    ...(releases(config) && !checks ? [`Still to be said, or "merge" refuses: ${CHECKS}.`] : []),
  ].join("\n");
}

/** Puts the stop into the settings of Claude Code for this application, beside what stands there. */
function stopper(root) {
  const text = here(root, CLAUDE),
    all = text === null ? {} : parsed(text, CLAUDE),
    before = (all.hooks ??= {}).PreToolUse ?? [];
  if (JSON.stringify(before).includes("hadi-gate.mjs")) return;
  all.hooks.PreToolUse = [
    ...before,
    {
      matcher: "Edit|MultiEdit|Write|NotebookEdit",
      hooks: [{ type: "command", command: `node "$CLAUDE_PROJECT_DIR/${SELF}" hook` }],
    },
  ];
  write(root, CLAUDE, `${JSON.stringify(all, null, 2)}\n`);
}

const load = (root, id) => {
  if (!PIECE.test(id)) stop("a piece is like L001");
  const path = `${LINE}/${id}.json`;
  return parsed(here(root, path) ?? stop(`${path} is not there`), path);
};
const ids = (root) =>
  existsSync(join(root, LINE)) ? readdirSync(join(root, LINE)).map(idOf).filter(Boolean).sort() : [];
/** Where a number may be taken already: the branch where work is joined, and the live one. */
const shared = (root) => [...new Set([joined, main].map((of) => quiet(() => of(root))).filter(Boolean))];
/** The next number, over what is here and what is on GitHub, as far as it was fetched. */
const next = (root) => {
  const there = shared(root).flatMap((b) => git(root, ["ls-tree", "-r", "--name-only", b, "--", LINE]).split("\n"));
  // And on every branch of GitHub that was fetched: somebody else may be at work there.
  there.push(...git(root, ["log", "--remotes", "--format=", "--name-only", "--", LINE]).split("\n"));
  const last = Math.max(0, ...[...ids(root), ...there.map(idOf).filter(Boolean)].map((id) => Number(id.slice(1))));
  return `L${String(last + 1).padStart(3, "0")}`;
};
/** The piece at hand: the one named, else the only one that is not finished. For stations 9 and 10 the only one that waits for them. */
function current(root, options, station) {
  if (options.piece) return load(root, need(options, "piece"));
  const open = ids(root)
    .map((id) => load(root, id))
    .filter((d) => {
      const s = replay(d);
      if (station > 8) return s.closed[8] && !s.closed[station];
      // Stations 1 to 5 alone are a piece too: the plan that the batches come from.
      return s.open || !(s.closed[8] || (planned(d.way) && PLAN.every((n) => s.closed[n]) && !(6 in s.work)));
    });
  if (open.length === 1) return open[0];
  return stop(
    open.length
      ? `more than one piece is open (${open.map((d) => d.piece).join(", ")}): say which with --piece`
      : "no piece is open: name one with --piece, or open one with new",
  );
}
/** What of these paths is not committed yet. */
const unsaved = (root, paths) => git(root, ["status", "--porcelain", "--untracked-files=all", "--", ...paths]).trim();
const marked = (root, options) => {
  const base = need(options, "base", null) ?? main(root),
    dirty = unsaved(root, codeOf(root, base));
  if (dirty)
    stop(
      `commit the code first, so that the review is of what is merged:\n${dirty.split("\n").slice(0, 8).join("\n")}`,
    );
  return codeMark(root, base, "HEAD");
};
const where = (data, s) => {
  const at = s.open ? `${named(s.open)} is open${s.waiting ? ", the owner is waited for" : ""}` : "no station is open";
  return `${data.piece} ${data.name}: ${at}. Passed: ${Object.keys(s.closed).join(", ") || "none"}.`;
};
const asking = (d) => `  ${d.id} (${KINDS[d.kind]}): ${tidy(d.what)}\n    موافق ${token(d)}`;

/** The papers of the working folder that the steps of a piece stand on. */
const desk = (root) => {
  const names = quiet(() => readdirSync(join(root, "docs"), { recursive: true }), []);
  return new Map(
    names
      .filter((f) => /\.(?:md|json)$/.test(f))
      .map((f) => `docs/${f.replaceAll("\\", "/")}`)
      .map((f) => [f, here(root, f) ?? ""]),
  );
};
const elsewhereHere = (root, docs, id, state) =>
  elsewhere(pieces(docs), id, told(state), tasks(quiet(() => papers(root, main(root)), new Map())));
/** The tasks of a batch that are this piece's, by the papers of the working folder. */
function chosen(root, data, o, docs) {
  const now = replay(data),
    files = tasks(docs),
    { taken, done } = elsewhereHere(root, docs, data.piece, now),
    mine = [...files].filter(([no]) => !taken.has(no)),
    batches = [...new Set(mine.map(([, t]) => t.batch))],
    said = need(o, "batch", null) ?? now.batch ?? (batches.length === 1 ? batches[0] : null),
    batch = said === "none" ? null : said;
  if (batches.length > 1 && !said)
    stop(
      `the tasks are of more than one batch (${batches.map((b) => b ?? "none").join(", ")}): say which with --batch`,
    );
  const list = mine.filter(([, t]) => t.batch === batch);
  if (!list.length)
    stop(
      `no task in docs/tasks/ is of this piece${batch ? ` (Batch: ${batch})` : ""}: cut the batch into tasks, a file for each, and commit them before the yes ("Cut the batch" in the skill build-line)`,
    );
  if (data.way === "page" && list.length > 1)
    stop(`one page or feature is one task, and here are ${list.length}: a batch is opened with --way existing`);
  return { files, done, batch, list };
}
/** Writes the checklist of a piece, or adds what came to it since. */
function checklist(root, o) {
  const data = current(root, o),
    now = replay(data);
  if (data.way === "short") stop("a short change has no checklist");
  if (!(now.open >= 6 || now.closed[6])) stop("the checklist belongs to a batch: start 6 first");
  const docs = desk(root),
    list = lists(data.way) ? chosen(root, data, o, docs).list.map(([no]) => no) : [],
    path = sheetOf(data.piece),
    had = sheetRows(docs.get(path)),
    fresh = [...linesOf(data, docs, tasks(docs), [...list, ...listOf(now)])].filter(([no]) => !had.has(no));
  if (!fresh.length) return `${path} has every row.`;
  write(root, path, written(data, docs.get(path), fresh));
  return `${path}: added ${fresh.map(([no]) => no).join(", ")}. Fill "${HEAD[PLAN_BOX]}" before the yes to the plan.`;
}
/** The checklist as it was saved must be as full as the step asks. It gives the pages and views its plan shows. */
function sheetHere(root, data, state, o) {
  if (unsaved(root, [SHEETS, ASKS])) stop(`commit ${SHEETS} and ${ASKS} first`);
  const docs = papers(root, "HEAD"),
    from = quiet(() => git(root, ["merge-base", need(o, "base", null) ?? main(root), "HEAD"]).trim()),
    before = from ? papers(root, from) : new Map(),
    was = quiet(() => pieces(before)[data.piece]?.state);
  const { faults } = walked(root, { data, state }, was, {
    ...{ docs, files: tasks(docs), others: new Set(ids(root)), open: opener(root, "HEAD", docs) },
    ...{ before, from, head: "HEAD", out: releases(own(root)) },
  });
  if (faults.length)
    stop(
      `${data.way === "short" ? "the asks are not answered" : "the checklist is not ready"}:\n${faults.map((f) => `- ${f}`).join("\n")}`,
    );
  const plan = box(sheetRows(docs.get(sheetOf(data.piece))).get(SHOTS)?.[0], PLAN_BOX);
  return NOT_NEEDED.test(plan) ? [] : shots(plan).map((s) => s.name);
}
/** What the yes to a plan is given to: the saved tasks of the batch, each fit to be built and checked. */
function listed(root, data, o) {
  if (unsaved(root, ["docs/tasks", "docs/product.md"]))
    stop("commit docs/tasks/ and docs/product.md first: the yes is to what is saved");
  const docs = desk(root),
    features = rows(docs.get("docs/product.md"), "P"),
    { files, done, batch, list } = chosen(root, data, o, docs);
  const names = new Set(list.map(([no]) => no)),
    later = [
      ...new Set(
        need(o, "later", "")
          .split(/[\s,]+/)
          .filter(Boolean),
      ),
    ],
    strange = later.filter((no) => !features.has(no)),
    faults = list.flatMap(([no, t]) => [
      ...unfit(t, features, data.way),
      ...(features.size ? t.features.filter((p) => !features.has(p)) : []).map(
        (p) => `${t.file}: ${p} is written nowhere`,
      ),
      ...t.after
        .filter((a) => a === no || !(names.has(a) || done.has(a)))
        .map((a) => `${t.file} comes after ${a}, which is neither done nor in this batch`),
    ]);
  if (strange.length) stop(`--later: ${strange.join(", ")} is not in docs/product.md`);
  const built = new Set([...later, ...[...files.values()].flatMap((t) => t.features)]),
    loose = [...features].filter(([no, all]) => !built.has(no) && !all.some(gone)).map(([no]) => no);
  if (loose.length && data.way !== "page")
    faults.push(
      `no task names ${loose.join(", ")} of docs/product.md: write one, or say that it is not in this batch with --later ${[...later, ...loose].join(",")}`,
    );
  if (faults.length) stop(`the list is not ready for the yes:\n${faults.map((f) => `- ${f}`).join("\n")}`);
  return { tasks: [...names], ...(batch && { batch }), ...(later.length && { later }) };
}
/** A pattern of the settings as git reads it: `*` stays inside a folder, `**` goes through them. */
const like = (pattern) =>
  new RegExp(
    `^${pattern
      .split(/(\*\*\/|\*)/)
      .map((t) => (t === "**/" ? "(?:.*/)?" : t === "*" ? "[^/]*" : t.replace(/[.+?^${}()|[\]\\]/g, "\\$&")))
      .join("")}$`,
  );
/** Before the first file of code: Claude Code asks this before it writes a file, and does not write it on a refusal (code 2). */
function hook(root) {
  const { tool_input: input } = JSON.parse(readFileSync(0, "utf8")),
    asked = input?.file_path ?? input?.notebook_path;
  if (!asked || here(root, CONFIG) === null) return "";
  // The application may be opened through a link: the folder the file really goes into counts.
  let folder = resolve(root, asked),
    rest = "";
  while (!existsSync(folder) && dirname(folder) !== folder) {
    rest = join(basename(folder), rest);
    folder = dirname(folder);
  }
  const path = relative(realpathSync(root), join(realpathSync(folder), rest)).replaceAll("\\", "/");
  if (/^(?:\.\.\/|\/|[a-z]:|docs\/)|\.md$/i.test(path)) return "";
  // The newest first: it is the one at work. A log that cannot be read is told by the check, and must not stop another piece.
  if (
    ids(root)
      .reverse()
      .some((id) => quiet(() => replay(load(root, id)))?.building)
  )
    return "";
  // Settings that cannot be read are told by the check too, and can be repaired here.
  if (quiet(() => settings(here(root, CONFIG)).papers)?.some((p) => like(p).test(path))) return "";
  if (quiet(() => git(root, ["check-ignore", "-q", "--", path])) !== null) return "";
  return stop(
    `${path} is code, and no piece in ${LINE}/ is open for building. Open one with new, or go on with the one it belongs to: its plan, the yes to it, then the code. A small change goes the short way: new "…" --way short, then start 6.`,
  );
}

/** The mark of a task: of the code now, or its own when nothing changed since and only `hidden` is added to it. */
const again = (tasks, no, mark, hidden) =>
  (hidden && tasks.at(-1)?.mark === mark && tasks.findLast((t) => t.task === no)?.mark) || mark;
/** The step each command writes. */
const STEPS = {
  start: ({ n, o }) => ({ station: n, ...(o.why && { why: need(o, "why") }) }),
  ask: ({ n }) => ({ station: n }),
  yes: ({ root, n, o, data }) => {
    const by = need(o, "by");
    if (by === "rule" && !own(root).goOn) stop(`${CONFIG} does not say that the owner has a standing rule to go on`);
    const yes = { station: n, by, says: need(o, "says"), ...(n === 6 && { sheet: SHEET }) };
    if (n === 6 && lists(data.way)) return { ...yes, ...listed(root, data, o) };
    if (o.batch || o.later) stop("--batch and --later belong to the yes of station 6 in a planned piece");
    return yes;
  },
  skip: ({ n, o }) => ({ station: n, why: need(o, "why") }),
  task: ({ root, plain, o, data }) => ({
    task: plain[0],
    mark: again(replay(data).tasks, plain[0], marked(root, o), o.hidden),
    ...(o["no-code"] && { instead: need(o, "no-code") }),
    ...(o.hidden && { hidden: need(o, "hidden") }),
  }),
  pass: ({ root, n, o, data }) => ({
    station: n,
    note: need(o, "note"),
    ...(data.way === "short" && (n === 7 || n === 8) && { sheet: SHEET }),
    ...(n === 8 && { mark: marked(root, o) }),
    ...(n === 9 && { back: need(o, "back") }),
  }),
  decide: ({ plain, data }) => ({
    id: `${data.piece}-D${replay(data).decisions.length + 1}`,
    kind: plain[0],
    what: tidy(plain[1]) || stop('say what is decided: decide delete "…"'),
  }),
  agree: ({ plain, o }) => ({ id: plain[0], says: need(o, "says") }),
  withdraw: ({ plain, o }) => ({ id: plain[0], why: need(o, "why") }),
};

function open(root, plain, options, at) {
  const name = tidy(plain[0]) || stop("the piece has no name"),
    way = need(options, "way"),
    from = need(options, "from", null),
    fault = need(options, "fault", null),
    seen = need(options, "seen", null);
  if (!Object.hasOwn(WAYS, way)) stop(`--way is one of ${Object.keys(WAYS).join(", ")}`);
  if (way === "repair" && !fault) stop("--fault is missing: the piece the fault came with, or none");
  if (from) {
    const plan = load(root, from);
    if (plan.from || !planned(plan.way)) stop(`${from} is no plan: name the piece that passed stations 1 to 5`);
  }
  if (fault && fault !== "none") load(root, fault);
  if (seen && !/^\d{4}-\d\d-\d\d$/.test(seen)) stop("--seen is a day such as 2026-01-31");
  const piece = next(root);
  save(root, {
    piece,
    name,
    way,
    ...(from && { from }),
    ...(fault && { fault }),
    ...(seen && { seen }),
    opened: at,
    log: [],
  });
  return `${piece} ${name} is open in ${LINE}/${piece}.json.`;
}
function renumber(root, id) {
  const data = load(root, id ?? ""),
    there = shared(root).map((b) => quiet(() => JSON.parse(read(root, b, `${LINE}/${id}.json`))));
  if (there.some((t) => t?.opened === data.opened)) stop(`${id} is on the main version already: its number stays`);
  const piece = next(root);
  data.was = [...(data.was ?? []), id];
  save(
    root,
    JSON.parse(
      JSON.stringify(data).replaceAll(`"${id}-D`, `"${piece}-D`).replace(`"piece":"${id}"`, `"piece":"${piece}"`),
    ),
  );
  rmSync(join(root, `${LINE}/${id}.json`));
  const sheet = here(root, sheetOf(id)),
    asks = here(root, ASKS),
    own = new RegExp(`\\b${id}\\b`, "g");
  if (sheet !== null) {
    write(root, sheetOf(piece), sheet.replace(id, piece));
    rmSync(join(root, sheetOf(id)));
  }
  // The asks this branch wrote for the piece go with it, not those of the piece that has the number on the main version.
  if (asks !== null) {
    const theirs = new Set(shared(root).flatMap((b) => (read(root, b, ASKS) ?? "").split("\n")));
    const mine = asks.split("\n").map((l) => (theirs.has(l) ? l : l.replace(own, piece)));
    write(root, ASKS, mine.join("\n"));
  }
  return `${id} is ${piece} now. A decision the owner said yes to has a new line, and needs that yes again.`;
}

/** Puts the code of an earlier version here. The papers stay, the record of what was broken among them. */
function takeBack(root, version) {
  const base = main(root);
  if (!version || version.startsWith("-") || !exists(root, `${version}^{commit}`))
    stop("back to which version? It is not here");
  if (git(root, ["status", "--porcelain"]).trim()) stop("commit or put away what is not saved first");
  if (quiet(() => git(root, ["merge-base", "--is-ancestor", base, "HEAD"])) === null)
    stop(`this branch is behind: begin one from ${base}, or merge it in first`);
  const paths = [...codeOf(root, base), ...GUARD.map((f) => `:(exclude)${f}`)],
    clean = earlier(root, base, version, paths);
  git(root, [...["restore", `--source=${version}`, "--staged", "--worktree", "--"], ...paths]);
  return [
    `The code is as it was in ${version}, and the papers as they are now. The data does not go back with it.`,
    clean
      ? "Commit it, then check."
      : `${base} never stood so, or it was taken back from there: the check asks for a piece and a review, as for any change. Open one before you commit it.`,
  ].join("\n");
}
/** The files a review answers for. */
function covered(root, options) {
  const base = need(options, "base", null) ?? main(root),
    all = quiet(() => changed(root, base, "HEAD", codeOf(root, base)), []);
  return all.length
    ? `\nThis review answers for ${all.length} file${all.length > 1 ? "s" : ""} of code: ${all.slice(0, 40).join(", ")}${all.length > 40 ? ", …" : ""}.`
    : "";
}
async function run(root, argv) {
  const [command, ...rest] = argv,
    { plain, options } = words(rest);
  if (!Object.hasOwn(KNOWN, command ?? "")) stop(`the commands are: ${Object.keys(KNOWN).join(", ")}`);
  for (const o of Object.keys(options)) if (!KNOWN[command].split(" ").includes(o)) stop(`${command} has no --${o}`);
  const at = new Date().toISOString();
  if (Object.hasOwn(STEPS, command)) {
    const n = Number(plain[0]),
      data = current(root, options, n);
    data.log.push({ at, do: command, ...STEPS[command]({ root, plain, o: options, data, n }) });
    const after = replay(data);
    if (command === "task" || (command === "pass" && n === 6)) {
      const docs = desk(root),
        files = tasks(docs),
        { taken, done } = elsewhereHere(root, docs, data.piece, after),
        faults = command === "task" ? telling(after, files, done, after.tasks.length - 1) : left(after, files, taken);
      if (faults.length) stop(faults.join("\n"));
    }
    if (["yes 6", "pass 7", "pass 8"].includes(`${command} ${n}`)) {
      const views = sheetHere(root, data, after, options);
      if (command === "yes") Object.assign(data.log.at(-1), { views });
    }
    save(root, data);
    if (command === "yes" && after.list && n === 6)
      return `${where(data, after)}\nThe yes is to ${after.list.join(", ")}${options.later ? `. Not in this batch: ${need(options, "later")}` : ""}.`;
    if (command === "pass" && n === 8) return where(data, after) + covered(root, options);
    if (command !== "decide") return where(data, after);
    const d = after.decisions.at(-1);
    return `It waits for the owner. ${CHAT.includes(d.kind) ? `Their yes in the conversation is enough: agree ${d.id} --says "<their words>". Or on` : "On"} the pull request, written by hand on the GitHub site, a comment with the second line alone:\n${asking(d)}`;
  }
  if (command === "init") return init(root, options);
  if (command === "new") return open(root, plain, options, at);
  if (command === "checklist") return checklist(root, options);
  if (command === "renumber") return renumber(root, plain[0]);
  if (command === "back") return takeBack(root, plain[0]);
  if (command === "report") {
    const config = own(root);
    return report(root, "HEAD", config, Date.now(), config.main ? main(root) : "HEAD");
  }
  if (command === "check") {
    const base = need(options, "base", null) ?? main(root);
    if (!exists(root, `${base}^{commit}`)) stop(`${base} is not here: fetch it, or say another with --base`);
    const text = read(root, base, CONFIG);
    if (text === null) return NEW;
    const pr = need(options, "pr", null);
    const {
      faults,
      waiting,
      text: said,
    } = await judge(root, base, "HEAD", settings(text), pr ? [Number(pr) || stop("--pr is a number")] : null);
    process.exitCode = faults.length || waiting.length ? 1 : 0;
    return [
      said,
      ...(waiting.length && !pr ? ["Note: The owner's comments are looked at with --pr <number>."] : []),
      ...(git(root, ["status", "--porcelain"]).trim() ? ["Note: What is not committed was not looked at."] : []),
    ].join("\n");
  }
  if (command === "merge")
    return merge(root, Number(plain[0]) || stop("merge which pull request?"), need(options, "unchecked", null));
  if (command === "hook") return hook(root);
  return ci(root);
}
const NEW = "The gates are new here: they judge from the next change on.";

/** What the page of the release leaves open. An application that cannot be tried apart from its real data releases nothing by itself. */
function unready(text) {
  if (!text?.trim()) return [`${ROAD} is missing: until it is written nothing here is released by itself`];
  const open = text.split("\n").filter(
    (l, i, all) =>
      /<[^>\s][^>]*>/.test(l) ||
      /\|\s*\|\s*$/.test(l) ||
      // A question whose answer does not follow under it.
      (/^\s*-.*[:؟?]\s*$/.test(l) && !/^\s{2,}\S/.test(all[i + 1] ?? "")),
  );
  return open.length
    ? [
        `${ROAD} has ${open.length} line${open.length > 1 ? "s" : ""} with no answer: until each has one nothing here is released by itself`,
      ]
    : [];
}
/**
 * The whole judgement: the change, and the owner's comments on the pull requests it is in. `prs` is null where there is none
 * to ask.
 */
async function judge(root, base, head, config, prs, squashed) {
  const { wrong, open, decisions, code, moved, back, notes: odds } = check(root, base, head, config, { squashed }),
    faults = [...wrong, ...open],
    comments = [];
  if (decisions.length)
    for (const n of prs ?? [])
      for (const where of [`issues/${n}/comments`, `pulls/${n}/reviews`, `pulls/${n}/comments`])
        comments.push(...(await pages(root, `/repos/${repo(root)}/${where}`)));
  const { waiting, notes } = yeses(comments, decisions, config.owners);
  notes.push(...odds);
  const text = [
    ...(faults.length ? ["Not to be merged:", ...faults.map((f) => `- ${tidy(f)}`)] : []),
    ...(waiting.length
      ? [
          "Waits for the owner's own yes. A comment on the pull request, by hand, with the second line of each. One comment may hold them all:",
          ...waiting.map(asking),
        ]
      : []),
    ...(!faults.length && !waiting.length
      ? [`Every gate is closed${moved.length ? ` (${moved.join(", ")})` : ""}.${code ? "" : " No code is changed."}`]
      : []),
    ...(code && releases(config)
      ? [
          ...[git(root, ["rev-parse", "--short", base]).trim()].map(
            (v) => `The version to go back to is ${v}: back ${v}.`,
          ),
          ...unready(read(root, head, ROAD)).map((n) => `Note: ${n}.`),
        ]
      : []),
    ...notes.map((n) => `Note: ${tidy(n)}.`),
    ...(!faults.length && !waiting.length && code ? [BLIND] : []),
  ].join("\n");
  return { faults, waiting, back, text };
}
const BLIND =
  "What this cannot know: whether what is written is true, whether the owner really gave the yeses of stations 1 to 6, and whether who reviewed is someone else than who built.";
/** A branch on its way: red only for what is wrong already. What is still open is said, and refused before the merge. */
function underway(root, base, head, config, joins) {
  if (quiet(() => git(root, ["merge-base", base, head])) === null)
    return "This branch has nothing in common with the main version: it is not judged.";
  const { wrong, open, notes, decisions } = check(root, base, head, config, { joins }),
    { waiting, notes: said } = yeses([], decisions, config.owners),
    list = (all) => all.map((f) => `- ${tidy(f)}`);
  process.exitCode = wrong.length ? 1 : 0;
  return [
    ...(wrong.length ? ["Wrong already:", ...list(wrong)] : ["Nothing is wrong so far."]),
    ...(open.length ? ["Still open before the merge:", ...list(open)] : []),
    ...(waiting.length ? [`Waits for the owner's yes: ${waiting.map((d) => d.id).join(", ")}`] : []),
    ...[...notes, ...said].map((n) => `Note: ${tidy(n)}.`),
  ].join("\n");
}
/** Brings a pull request and what it goes into here, and judges it by the settings of the main version. */
async function judgePull(root, n, pr) {
  git(root, [
    "fetch",
    "-q",
    "--no-tags",
    "origin",
    `+refs/pull/${n}/head:refs/hadi/head`,
    `+refs/heads/${pr.base.ref}:refs/hadi/base`,
  ]);
  return judge(root, "refs/hadi/base", sha(pr.head.sha), settings(read(root, "refs/hadi/base", CONFIG)), [n]);
}
/** The main version by the settings of the main version itself, `text`: a change that names another one is judged by the old. */
const liveOf = (text, otherwise) => saved(text).main ?? otherwise;

/**
 * Merges a pull request that GitHub's own rules would let through, were they there to ask. Into a live branch of its own
 * the commits go as they are: joined into one, the branch they come from would carry them again the next time.
 * `unchecked` is why a change that goes back does not wait for checks that did not run.
 */
async function merge(root, n, unchecked) {
  const at = `/repos/${repo(root)}`,
    pr = await api(root, "GET", `${at}/pulls/${n}`),
    head = sha(pr.head.sha);
  if (pr.state !== "open" || pr.draft) stop(`#${n} is ${pr.draft ? "a draft" : pr.state}`);
  const joined = pr.base.repo.default_branch;
  git(root, ["fetch", "-q", "--no-tags", "origin", `+refs/heads/${joined}:refs/hadi/joined`]);
  const live = liveOf(read(root, "refs/hadi/joined", CONFIG), joined);
  if (pr.base.ref !== live) stop(`#${n} goes into ${pr.base.ref}: the gates stand before ${live}`);
  git(root, ["fetch", "-q", "--no-tags", "origin", `+refs/heads/${live}:refs/hadi/base`]);
  if (read(root, "refs/hadi/base", CONFIG) === null)
    stop(`${live} has no gates yet: this first merge is judged by nobody. Look at it, and merge it on GitHub`);
  const latest = new Map();
  for (const s of await pages(root, `${at}/commits/${head}/statuses`))
    if (!latest.has(s.context)) latest.set(s.context, s);
  const gate = latest.get(RESULT),
    bad = [],
    // What did not run, or not to its end. Nobody looked, and nothing was found.
    unseen = [];
  if (!gate) unseen.push("hadi-gate has not judged this version");
  else if (gate.creator?.login !== "github-actions[bot]")
    bad.push("the result of hadi-gate was not written by GitHub Actions");
  for (const [name, s] of latest)
    if (s.state !== "success")
      // An error of the gates is a fault of the check itself, and it is judged once more here.
      (s.state === (name === RESULT ? "error" : "pending") ? unseen : bad).push(
        `${name}: ${s.state}${s.description ? `, ${s.description}` : ""}`,
      );
  const runs = await pages(root, `${at}/commits/${head}/check-runs`, (x) => x.check_runs);
  // One that was cancelled says nothing when a newer one of the same name ended well. Nor does the run of the gates
  // themselves: a comment cancels it, runs somewhere else, and writes the result that counts here.
  const replaced = (c) =>
    c.conclusion === "cancelled" &&
    (c.name === RUN ||
      runs.some((o) => o.name === c.name && o.app?.id === c.app?.id && o.id > c.id && o.conclusion === "success"));
  for (const c of runs)
    if (replaced(c)) continue;
    else if (c.status !== "completed" || !["success", "neutral", "skipped"].includes(c.conclusion))
      (c.name === RUN || c.status !== "completed" || UNENDED.includes(c.conclusion) ? unseen : bad).push(
        `${c.name}: ${c.conclusion ?? c.status}`,
      );
  // Judged once more: the main version may have moved since, and a result can be written by more than the check.
  const now = await judgePull(root, n, pr);
  if (now.faults.length || now.waiting.length) bad.push(now.text);
  unseen.push(...absent(root, [...runs, ...[...latest].map(([name, s]) => ({ name, conclusion: s.state }))]));
  const back = now.back && !now.back.beside.length;
  if (unchecked && !back)
    bad.push(
      now.back
        ? `--unchecked is for going back alone, and ${now.back.beside.join(", ")} changes beside it`
        : "--unchecked is for a change that goes back to an earlier main version, and for no other",
    );
  if (bad.length || (unseen.length && !unchecked))
    stop(
      [
        `#${n} is not merged:`,
        ...[...bad, ...unseen].map((b) => `- ${b}`),
        ...(back && !bad.length
          ? [
              `It goes back to ${now.back.at}, which ran before. When people are held up, do not wait for these checks: merge ${n} --unchecked "<what is broken>"`,
            ]
          : []),
      ].join("\n"),
    );
  const done = await api(root, "PUT", `${at}/pulls/${n}/merge`, {
    sha: head,
    merge_method: pr.base.ref === joined ? "squash" : "merge",
    ...(unchecked &&
      unseen.length && { commit_message: `Gone back without waiting for the checks: ${tidy(unchecked)}` }),
  });
  if (!done?.merged) stop(`#${n} is not merged: ${done?.message ?? "no answer"}`);
  const without = unchecked
    ? unseen
    : now.back || runs.some((c) => c.name !== RUN) || latest.size > 1
      ? []
      : ["none of the application's own checks ran on it"];
  return [`#${n} is merged: ${done.sha}`, ...without.map((u) => `Note: merged without this: ${u}.`)].join("\n");
}
/** How a run ends that found nothing, since it did not come to its end. */
const UNENDED = ["cancelled", "timed_out", "startup_failure", "stale"];
/** What must have run on the version that is merged and did not: one that never ran is not there to be red. */
function absent(root, ended) {
  // The main version of now says which, unless this change says it anew: that has the owner's yes, or was refused.
  const config = settings(read(root, "refs/hadi/base", CONFIG)),
    said = (ref) => quiet(() => settings(read(root, ref, CONFIG)).checks),
    brought = said("refs/hadi/head"),
    before = said(git(root, ["merge-base", "refs/hadi/base", "refs/hadi/head"]).trim()),
    must = brought && String(brought) !== String(before) ? brought : config.checks,
    names = [...new Set(ended.map((c) => c.name))].filter((name) => ![RUN, RESULT].includes(name)),
    lacks = (must ?? []).flatMap((name) => {
      const of = ended.filter((c) => c.name === name);
      if (!of.length) return [`${name}: it never ran on this version`];
      return of.every((c) => ["skipped", "neutral"].includes(c.conclusion))
        ? [`${name}: it was ${of[0].conclusion} on this version, so it looked at nothing`]
        : [];
    });
  if (!must && releases(config)) lacks.push(`it is not said ${CHECKS}`);
  if (lacks.length) lacks[0] += `. Of the application's own ran: ${names.join(", ") || "none"}`;
  return lacks;
}

/** In GitHub Actions: judges a pull request and writes the result on its version, or looks at what reached the main version. */
async function ci(root) {
  const event = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH ?? stop("this runs in GitHub Actions"), "utf8")),
    at = `/repos/${repo(root)}`,
    out = (text) => {
      if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${text}\n`);
      return text;
    };
  if (process.env.GITHUB_EVENT_NAME === "push") {
    const { before, after, ref } = event,
      name = ref?.replace("refs/heads/", ""),
      // The main version as it was before this push says whether it is the main version, and else the one checked out here.
      own = quiet(() => liveOf(read(root, before, CONFIG), event.repository?.default_branch)),
      branch = own === name ? own : liveOf(here(root, CONFIG), event.repository?.default_branch);
    if (/^0+$/.test(after)) return "The branch was taken away.";
    if (branch && ref !== `refs/heads/${branch}`) {
      const base = `origin/${branch}`,
        text = read(root, base, CONFIG);
      if (text === null) return NEW;
      if (read(root, sha(after), CONFIG) === null)
        return "This branch is older than the gates: it is judged before its merge.";
      return out(underway(root, base, after, settings(text), `origin/${event.repository?.default_branch}`));
    }
    if (/^0+$/.test(before)) return NEW;
    if (quiet(() => git(root, ["merge-base", "--is-ancestor", sha(before), sha(after)])) === null) {
      process.exitCode = 1;
      return out(
        "The history of the main version was written over: what went in cannot be judged. Look at it by hand.",
      );
    }
    const old = read(root, before, CONFIG);
    if (old === null) return NEW;
    const config = settings(old),
      prs = (await api(root, "GET", `${at}/commits/${after}/pulls`)).map((pr) => pr.number);
    const { faults, waiting, text } = await judge(root, before, after, config, prs, true);
    const past = faults.length || waiting.length;
    process.exitCode = past ? 1 : 0;
    return out(
      `${past ? "This reached the main version past the gates.\n\n" : ""}${text}\n\n${report(root, after, config)}`,
    );
  }
  const n = Number(event.pull_request?.number ?? event.issue?.number) || stop("the event names no pull request"),
    pr = await api(root, "GET", `${at}/pulls/${n}`);
  if (pr.state !== "open") return `#${n} is ${pr.state}.`;
  // The result belongs to a version, not to a pull request: one that goes elsewhere must not open the way into the main version.
  // Settings that cannot be read are told by the judgement.
  if (pr.base.ref !== quiet(() => liveOf(here(root, CONFIG), pr.base.repo.default_branch), pr.base.ref))
    return `#${n} goes into ${pr.base.ref}: it is judged when it goes into the main version.`;
  const mark = (state, description) =>
    api(root, "POST", `${at}/statuses/${sha(pr.head.sha)}`, {
      state,
      context: RESULT,
      description: tidy(description).slice(0, 140),
      target_url: `${process.env.GITHUB_SERVER_URL ?? "https://github.com"}/${repo(root)}/actions/runs/${process.env.GITHUB_RUN_ID ?? ""}`,
    });
  try {
    const { faults, waiting, text } = await judgePull(root, n, pr);
    if (faults.length) await mark("failure", `${faults.length} to put right: ${faults[0]}`);
    else if (waiting.length) await mark("pending", `Waits for the owner's yes: ${waiting.map((d) => d.id).join(", ")}`);
    else await mark("success", "Every gate is closed");
    return out(text);
  } catch (e) {
    await mark("error", "The check itself failed: see its page");
    throw e;
  }
}

if (
  (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) ||
  /hadi-gate(\.mjs)?$/.test(process.argv[1] ?? "")
) {
  try {
    const root = git(process.cwd(), ["rev-parse", "--show-toplevel"]).trim(),
      said = await run(root, process.argv.slice(2));
    if (said) console.log(said);
  } catch (e) {
    console.error(e instanceof Stop ? e.message : e);
    // A 2 from the hook keeps a file from being written: only a refusal does that, never a fault of the hook itself.
    process.exitCode = process.argv[2] === "hook" && !(e instanceof Stop) ? 1 : 2;
  }
}
