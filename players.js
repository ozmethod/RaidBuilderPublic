// The Players page: profiles, relationships and Warcraft Logs parses.

import { call, run } from "./api.js";
import { $, askText, button, dialog, el, icon, localDay, options, paragraph, status, table, title } from "./ui.js";

let part = "profiles";

export async function openPage() {
  for (const b of document.querySelectorAll("#player-tabs button")) {
    b.classList.toggle("on", b.dataset.tab === part);
    b.setAttribute("aria-pressed", String(b.dataset.tab === part));
  }
  for (const p of document.querySelectorAll("#players > [data-part]")) p.hidden = p.dataset.part !== part;
  await { profiles: loadProfiles, relationships: loadRelationships, parses: loadParses }[part]();
}

for (const b of document.querySelectorAll("#player-tabs button")) {
  b.onclick = async () => {
    if (!(await mayLeave())) return;
    part = b.dataset.tab;
    await openPage();
  };
}

// ---------------------------------------------------------------- profiles
let people = [];
let open = null; // the profile being edited
let chosen = {}; // {class: {main, off, flex}}
let before = "";

const fields = () => JSON.stringify([$("p-label").value, $("p-notes").value, chosen, $("p-low").checked, $("p-lead").checked]);

/** Ask before edits to a profile are lost. */
export async function mayLeave() {
  if (!open || $("profile-form").hidden || fields() === before) return true;
  const go = await dialog("Discard your changes?", paragraph(`The changes to ${open.name} are not saved.`), { choices: [{ label: "Discard changes", value: true }] });
  if (go) open = null;
  return Boolean(go);
}

async function loadProfiles() {
  people = await call("profiles");
  drawPeople();
  if (open && people.some((p) => p.id === open.id)) await openProfile(open.id);
  else {
    open = null;
    $("profile-form").hidden = true;
  }
}

function drawPeople() {
  const words = $("profile-search").value.toLowerCase();
  const text = (p) => `${p.name} ${p.search} ${p.low ? "low priority" : ""} ${p.lead ? "raid lead" : ""} ${p.flex.map((k) => `flex ${k}`).join(" ")}`.toLowerCase();
  const found = people.filter((p) => text(p).includes(words));
  $("profile-list").replaceChildren(
    ...found.map((p) =>
      el(
        "button",
        { type: "button", class: p.id === open?.id ? "on" : "", onclick: async () => (await mayLeave()) && openProfile(p.id) },
        el("span", {}, p.name),
        el("small", {}, [p.lead && "Raid lead", ...p.flex.map((k) => `Flex ${k}`), p.low && "Low priority"].filter(Boolean).join(" · ")),
      ),
    ),
    ...(people.length ? [] : [el("p", { class: "muted" }, "Profiles appear after you build a schedule.")]),
  );
}

export async function openProfile(id) {
  open = await call("profile", id);
  chosen = Object.fromEntries(open.characters.map(({ cls, main, off, flex }) => [cls, { main, off, flex }]));
  $("profile-form").hidden = false;
  $("p-name").textContent = open.name;
  $("p-discord").title = `Discord ID ${open.id}. Click to copy it.`;
  $("p-label").value = open.label;
  $("p-notes").value = open.notes;
  $("p-low").checked = open.low_priority;
  $("p-lead").checked = open.raid_lead;
  $("p-lead-why").textContent = open.lead_reason
    ? `Ticked automatically: ${open.lead_reason}. Untick if that is wrong; it stays off.`
    : "The schedule tries to put one in every raid.";
  const items = (rows, none) => (rows.length ? rows : [none]).map((text) => el("li", rows.length ? {} : { class: "muted" }, text));
  $("p-observed-title").textContent = `Seen in signups (${open.observed.length})`;
  $("p-observed").replaceChildren(...items([...open.observed, `Names: ${open.aliases.join(", ")}`], ""));
  $("p-parses-title").textContent = `Warcraft Logs parses (${open.parses.length})`;
  $("p-parses").replaceChildren(...items(open.parses.map(([text, time]) => `${text} (${time ? localDay(time) : "not refreshed"})`), "No linked parses."));
  drawCharacters();
  before = fields();
  drawPeople();
}

/** One line for each class they have raided with. */
function drawCharacters() {
  const rows = open.characters.map(({ cls, name, icon: picture, mains, offs, flexes }) => {
    const mine = chosen[cls];
    const menu = (label, entries, value, change) => el("select", { "aria-label": `${label}, ${title(cls)}`, onchange: (e) => change(e.target.value) }, ...options(entries, value));
    const who = el("span", { class: `who-plays ${cls}`, title: title(cls) }, icon(picture), el("b", {}, name), el("small", { class: "muted" }, title(cls)));
    return [
      who,
      menu("Preferred spec", mains, mine.main, (v) => (mine.main = v)),
      menu("Offspec", offs, mine.off, (v) => (mine.off = v)),
      flexes.length ? menu("Treat as flex", flexes, mine.flex.join("+"), (v) => (mine.flex = v ? v.split("+") : [])) : el("span", { class: "muted" }, "–"),
    ];
  });
  $("p-characters").replaceChildren(rows.length ? table(["Character", "Preferred spec", "Offspec", "Treat as flex"], rows) : el("p", { class: "muted" }, "None seen yet."));
}

$("profile-search").oninput = drawPeople;
$("p-discord").onclick = async () => {
  try {
    await navigator.clipboard.writeText(open.id);
    status(`Discord ID ${open.id} copied.`);
  } catch {
    status(`Discord ID: ${open.id}`); // no access to the clipboard
  }
};
$("profile-save").onclick = async () => {
  const saved = await run("save_profile", open.id, $("p-label").value, $("p-notes").value, chosen, $("p-low").checked, $("p-lead").checked);
  if (saved) await loadProfiles();
};

// ---------------------------------------------------------------- relationships
async function loadRelationships() {
  const { players, pairs } = await call("relationships");
  for (const id of ["rel-a", "rel-b"]) {
    const old = $(id).value;
    $(id).replaceChildren(...options([["", "Choose a player"], ...players], old));
  }
  const kind = { friend: "Prefer together", avoid: "Prefer apart" };
  $("rel-list").replaceChildren(
    pairs.length
      ? table(
          ["Player 1", "Player 2", "Preference", ""],
          pairs.map((p) => [...p.names, kind[p.kind], button("Remove", async () => (await run("remove_relationship", p.a, p.b)) && loadRelationships(), { class: "small" })]),
        )
      : el("p", { class: "muted" }, players.length > 1 ? "No preferences yet." : "Players appear after you build a schedule."),
  );
}

$("rel-add").onclick = async () => {
  if (!$("rel-a").value || !$("rel-b").value) return status("Choose two players.", true);
  if (await run("set_relationship", $("rel-a").value, $("rel-b").value, $("rel-kind").value)) await loadRelationships();
};

// ---------------------------------------------------------------- parses
let logs = null;
const ticked = new Set(); // record keys
const expanded = new Set(); // player IDs
let sort = { by: "name", down: false };

async function loadParses() {
  logs = await call("parses");
  const known = new Set(logs.players.flatMap((p) => p.records.map((r) => r.key)));
  for (const key of ticked) if (!known.has(key)) ticked.delete(key);
  if (document.activeElement !== $("wcl-id")) $("wcl-id").value = logs.client_id;
  $("wcl-secret").placeholder = logs.has_secret ? "Saved. Leave empty to keep it" : "";
  $("wcl-key").open = !logs.has_secret;
  $("wcl-warning").textContent = logs.warning;
  $("review-pending").textContent = `Characters without a player (${logs.pending})`;
  $("review-pending").disabled = !logs.pending;
  $("load-parse-signups").hidden = logs.has_signups;
  if ($("parse-raid").length === 1) {
    $("parse-raid").append(...logs.zones.map(([zone, name]) => el("option", { value: zone }, name)));
  }
  drawParses();
}

const result = (r) =>
  r.median === r.best && Number.isNaN(parseFloat(r.median)) ? r.median : `${r.median} / ${r.best}${r.amount ? ` · ${r.amount}` : ""}`;

/** The tooltip of a result: when it was checked, and the best DPS on each boss. */
const resultTip = (r) => [r.updated && `Checked ${localDay(r.updated)}`, r.bosses && `Best on each boss: ${r.bosses}`].filter(Boolean).join(". ");

/** The records of one player, one list for each character and spec. */
function bySpec(records) {
  const lines = new Map();
  for (const r of records) {
    const key = [r.name, r.cls, r.spec].join("|");
    lines.set(key, [...(lines.get(key) || []), r]);
  }
  return [...lines.values()];
}

/** The character that a spec's records are linked to; raids can have different ones. */
function linkedTo(line) {
  const found = new Map(); // by ID, as a record without a score doesn't know the name
  for (const { character } of line) {
    const id = character.match(/\d+(?=\)?$)/)?.[0];
    if (id && !found.get(id)?.includes("(")) found.set(id, character);
  }
  return [...found.values()].join(", ") || "not linked";
}

/** What to say about a spec's records together, and when the one checked longest ago was. */
function lineStatus(line) {
  const raids = new Map();
  for (const r of line) raids.set(r.status, [...(raids.get(r.status) || []), r.raid_name]);
  const days = line.map((r) => r.updated).filter(Boolean).sort();
  const errors = [...new Set(line.map((r) => r.error).filter(Boolean))];
  let text = [...raids.keys()][0];
  if (raids.size > 1) {
    const open = [...raids].filter(([s]) => s !== "Saved" && s !== "No logs");
    text = open.map(([s, names]) => `${s}: ${names.join(", ")}`).join(" · ") || "Checked";
  }
  return el(
    "span",
    { class: raids.has("Failed") ? "down" : "" },
    text,
    ...errors.map((e) => el("small", {}, e)),
    el("small", { class: "muted" }, days.length ? localDay(days[0]) : ""),
  );
}

/** One player's result for one raid: the values, or why there are none.
 * Of someone with DPS logs only it is the spec with the most DPS (picks). */
function raidCell(p, zone) {
  const here = p.records.filter((r) => r.raid === zone);
  const pick = here.find((r) => r.key === p.picks[zone]);
  if (pick) return result(pick);
  const scored = here.filter((r) => r.median !== "–" && r.median !== "No logs");
  if (scored.length === 1) return result(scored[0]);
  if (scored.length > 1) return "Several: see details";
  if (here.some((r) => r.median === "No logs")) return "No logs";
  return here.some((r) => r.character) ? "Linked" : here.length ? "–" : "";
}

/** The spec that raidCell shows, when the player has more than one. */
function pickedSpec(p, zone) {
  const pick = p.records.find((r) => r.key === p.picks[zone]);
  return pick && new Set(p.records.map((r) => r.spec)).size > 1 ? pick.spec.replace(" (dps)", "") : "";
}

function parseValue(p, by) {
  if (by === "name") return p.name.toLowerCase();
  const n = parseFloat(raidCell(p, by));
  return Number.isNaN(n) ? null : n;
}

function drawParses() {
  const words = $("parse-search").value.toLowerCase();
  const list = logs.players.filter(
    (p) => (!$("parse-week").checked || p.this_week) && [p.name, ...p.records.map((r) => `${r.name} ${r.character}`)].join(" ").toLowerCase().includes(words),
  );
  list.sort((a, b) => {
    const [x, y] = [parseValue(a, sort.by), parseValue(b, sort.by)];
    if (x === null || y === null) return (x === null) - (y === null); // people without a score stay last
    return (x < y ? -1 : x > y ? 1 : 0) * (sort.down ? -1 : 1);
  });
  const tick = (keys, label) => {
    const box = el("input", { type: "checkbox", "aria-label": label, checked: keys.every((k) => ticked.has(k)) });
    box.indeterminate = !box.checked && keys.some((k) => ticked.has(k));
    box.onchange = () => {
      for (const k of keys) box.checked ? ticked.add(k) : ticked.delete(k);
      drawParses();
    };
    return box;
  };
  const head = (by, text) =>
    button(text + (sort.by === by ? (sort.down ? " ▼" : " ▲") : ""), () => {
      sort = { by, down: sort.by === by ? !sort.down : by !== "name" };
      drawParses();
    }, { class: "plain" });
  const rows = [];
  for (const p of list) {
    const shown = expanded.has(p.id);
    const keys = p.records.filter((r) => !$("parse-week").checked || r.this_week).map((r) => r.key);
    const states = new Map();
    for (const r of p.records) states.set(r.status, (states.get(r.status) || 0) + 1);
    rows.push([
      tick(keys, `Tick ${p.name}`),
      button(`${shown ? "▾" : "▸"} ${p.name}`, () => {
        shown ? expanded.delete(p.id) : expanded.add(p.id);
        drawParses();
      }, { class: "plain", "aria-expanded": String(shown) }),
      ...logs.zones.map(([zone]) => el("span", {}, raidCell(p, zone), pickedSpec(p, zone) ? el("small", { class: "muted" }, pickedSpec(p, zone)) : "")),
      [...states].map(([s, n]) => `${n} ${s.toLowerCase()}`).join(" · "),
    ]);
    if (!shown) continue;
    for (const line of bySpec(p.records)) {
      const { name, cls, spec } = line[0];
      rows.push([
        tick(line.map((r) => r.key), `Tick ${name}, ${spec}`),
        el("span", { class: "inner" }, `${name}, ${title(cls)}, ${spec}`, el("small", { class: "muted" }, linkedTo(line))),
        ...logs.zones.map(([zone]) => {
          const r = line.find((x) => x.raid === zone);
          return r ? el("span", resultTip(r) ? { title: resultTip(r) } : {}, r.character ? result(r) : "–") : "";
        }),
        lineStatus(line),
      ]);
    }
  }
  $("parse-table").replaceChildren(
    list.length
      ? table(["", head("name", "Player"), ...logs.zones.map(([zone, name]) => head(zone, `${name} median / best`)), "Status"], rows)
      : el("p", { class: "muted" }, "Nobody to show. Players appear after you build a schedule or load the week's signups."),
  );
  for (const id of ["parse-link", "parse-unlink", "parse-refresh"]) $(id).disabled = !ticked.size;
  $("parse-count").textContent = ticked.size ? `${ticked.size} records ticked` : "";
}

const parseJob = async (name, ...args) => {
  const done = await run(name, ...args);
  await loadParses(); // also after a failure: part of it may have been saved
  return done;
};

$("parse-search").oninput = $("parse-week").onchange = drawParses;
$("wcl-save").onclick = async () => {
  if (await parseJob("save_credentials", $("wcl-id").value, $("wcl-secret").value)) $("wcl-secret").value = "";
};
$("load-parse-signups").onclick = () => parseJob("load_parse_signups");
$("parse-refresh").onclick = () => parseJob("refresh_parses", [...ticked], $("parse-reuse").checked, false, $("parse-raid").value);
$("parse-refresh-oldest").onclick = () => parseJob("refresh_parses", null, $("parse-reuse").checked, true, $("parse-raid").value);
$("parse-refresh-all").onclick = () => parseJob("refresh_parses", null, $("parse-reuse").checked, false, $("parse-raid").value);
$("parse-unlink").onclick = () => parseJob("unlink", [...ticked]);
$("parse-link").onclick = async () => {
  const where = await askText("Link a character", "Paste the character's Warcraft Logs page address, or its numeric ID. It is used for every record you ticked.", {
    label: "Character page or ID",
    go: "Find character",
  });
  if (where) await parseJob("link", [...ticked], where);
};
for (const [id, kind, heading, text] of [
  ["import-log", "report", "Import characters from a raid log", "Paste a Warcraft Logs report address or code for Onyxia, Barrow Deeps or Hyjal Summit. You review the matches before anything is saved."],
  ["import-guild", "guild", "Import guild characters", "Paste your guild's Warcraft Logs page address or its ID. You review the matches before anything is saved."],
]) {
  $(id).onclick = async () => {
    const where = await askText(heading, text, { label: "Address", go: "Import" });
    if (where) await review(await run("import_characters", kind, where));
  };
}
$("review-pending").onclick = async () => review(await run("review_pending"));

/** Go through which imported character belongs to which player. */
async function review(answer) {
  if (!answer?.links) return;
  let links = answer.links;
  const place = el("div", { class: "tall" });
  const update = async (name, ...args) => {
    try {
      const next = await call(name, ...args);
      links = next.links;
      note.textContent = next.message || "";
    } catch (e) {
      note.textContent = e.message;
    }
    draw();
  };
  const note = el("p", { class: "muted", role: "status" });
  // Players who already have their character only add to the list: shown when asked for.
  const linked = el("input", { type: "checkbox", id: "show-linked", onchange: () => draw() });
  const count = el("span");
  const draw = () => {
    count.textContent = `Show linked players (${links.rows.filter((r) => r.linked).length})`;
    const rows = links.rows.filter((r) => linked.checked || !r.linked).map((r) => {
      const choose = el("select", { "aria-label": `Character for ${r.name}` }, ...options([["", r.current.length ? "Keep current link" : "No link"], ...r.options.map(([id, name]) => [String(id), `${name} (${id})`])], r.proposed ? String(r.proposed) : ""));
      choose.onchange = () => (choose.value ? update("assign_link", r.row, Number(choose.value)) : update("clear_link", r.row));
      return [r.name, title(r.cls), r.raids.join(", "), r.current.join(", ") || "–", choose, r.reason];
    });
    place.replaceChildren(
      rows.length ? table(["Signed up as", "Class", "Raids", "Linked ID", "Character", "Why"], rows) : el("p", {}, "Every signed-up player already has a character."),
      ...(links.waiting.length ? [el("h3", {}, "Without a player"), el("p", {}, links.waiting.join(", ")), el("p", { class: "muted" }, "Kept for later when you save.")] : []),
    );
  };
  draw();
  const suggest = button("Suggest the rest by class", () => update("suggest_links"));
  const save = await dialog(
    "Who do these characters belong to?",
    [el("p", { class: "muted" }, `${links.title} · ${links.count} characters`), el("label", { class: "tick" }, linked, count), place, note, suggest],
    { choices: [{ label: "Save links", value: true, primary: true }] },
    { wide: true },
  );
  if (save) await parseJob("save_links");
}

