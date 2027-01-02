// The Raid rosters page: the schedule, who is where, warnings, reports and exports.

import { api, call, download, fetchFile, run } from "./api.js";
import { $, ROLE, copyText, dialog, el, icon, options, paragraph, status, table, tell } from "./ui.js";

let data = null;
let raid = 0;

export async function openPage() {
  data = await call("schedule");
  const entries = (data?.raids.length || 0) + 1;
  raid = Math.min(raid, Math.max(0, entries - 1));
  $("roster-tabs").hidden = !data;
  $("roster-empty").hidden = Boolean(data);
  // The export records attendance, so it only ever opens when someone clicks it.
  const last = document.querySelector("#roster-tabs .on")?.dataset.tab;
  await showTab(data ? (last && last !== "export" ? last : "raids") : null);
}

async function showTab(name) {
  for (const b of document.querySelectorAll("#roster-tabs button")) {
    b.classList.toggle("on", b.dataset.tab === name);
    b.setAttribute("aria-pressed", String(b.dataset.tab === name));
  }
  for (const part of document.querySelectorAll("#rosters > [data-part]")) part.hidden = part.dataset.part !== name;
  if (!name) return;
  $("warnings-tab").textContent = data.warnings.length ? `Signup warnings (${data.warnings.length})` : "Signup warnings";
  try {
    await { raids: drawRaids, players: drawPlayers, warnings: drawWarnings, report: drawReport, compare: drawPlacement, export: drawExport }[name]();
  } catch (e) {
    await tell("That didn't work", e.message);
  }
}

// ---------------------------------------------------------------- raids
const roleIcon = (m) =>
  m.role === "dps" ? { melee: "melee", ranged: m.cls.toLowerCase() === "hunter" ? "hunter" : "caster" }[m.dps_style] || "unknown" : m.role === "flex" ? "unknown" : m.role;

function seat(m) {
  const extra = [m.offspec && "offspec", ["tentative", "late", "bench"].includes(m.signup_status) && m.signup_status, m.signup_status === "unsigned" && "no signup"].filter(Boolean);
  return el(
    "div",
    { class: `card still ${m.cls.toLowerCase().replace(/[^a-z]/g, "")}` },
    icon(roleIcon(m)),
    el("b", {}, (m.raid_lead ? "RL · " : "") + m.name),
    el("span", {}, [`${ROLE[m.role] || "Flexible"} · ${m.spec}`, ...extra].join(" · ")),
  );
}

async function drawUnrostered() {
  const shown = data;
  const title = el("h2", {}, data.unrostered.title);
  if (!data.sections) {
    $("raid-detail").replaceChildren(title, el("p", {}, "Working out who and why…"));
    try {
      shown.sections = await call("unrostered");
    } catch (e) {
      return $("raid-detail").replaceChildren(title, el("p", {}, e.message));
    }
    if (shown !== data || raid !== data.raids.length) return;
  }
  const part = ({ title, note, people }) => [
    el("h3", {}, `${title} (${people.length})`),
    ...(note ? [el("p", {}, note)] : []),
    ...(people.length ? [table(["Player", "Class", "Why"], people.map((p) => [p.name, p.cls, p.why]))] : []),
  ];
  $("raid-detail").replaceChildren(title, ...data.sections.flatMap(part));
}

function drawRaids() {
  const { unrostered } = data;
  const last = data.raids.length; // the entry below the raids
  const open = (i) => () => {
    raid = i;
    drawRaids();
  };
  $("raid-list").replaceChildren(
    ...data.raids.map((r, i) =>
      el(
        "button",
        {
          type: "button",
          class: (i === raid ? "on " : "") + (r.cancelled ? "off" : ""),
          onclick: open(i),
        },
        el("span", {}, el("small", {}, r.night), r.name + (r.parse ? " ★ Parse Night" : "")),
        el("b", {}, r.incomplete ? `Incomplete ${r.filled}/${r.size}` : r.cancelled ? "Not running" : `${r.filled}/${r.size}`),
      ),
    ),
    el("button", { type: "button", id: "unrostered", class: raid === last ? "on" : "", onclick: open(last) }, el("span", {}, unrostered.title), el("b", {}, String(unrostered.count))),
  );
  if (raid === last) return drawUnrostered();
  const r = data.raids[raid];
  if (!r) return $("raid-detail").replaceChildren(el("p", {}, "No raids could be scheduled."));
  const covered = (e) => el("span", { class: e.covered ? "up" : "down" }, e.covered ? "Yes" : "No");
  $("raid-detail").replaceChildren(
    el("h2", {}, `${r.night} · ${r.name}${r.parse ? " · Parse Night" : ""}${data.state ? ` (${data.state})` : ""}`),
    ...r.lines.map((line) => el("p", {}, line)),
    el(
      "div",
      { class: "groups" },
      ...r.groups.map((g) =>
        el(
          "div",
          { class: `party${g.number ? "" : " loose"}` },
          g.number ? el("h4", {}, `Party ${g.number}`) : "",
          el("div", { class: "seats" }, ...g.members.map(seat), ...Array.from({ length: g.open }, () => el("div", { class: "open" }, "Open seat"))),
          ...(g.buffs.length ? [el("ul", { class: "buffs" }, ...g.buffs.map((b) => el("li", {}, b)))] : []),
        ),
      ),
    ),
    ...(r.effects.length
      ? [
          el("h3", {}, "Raid buffs and debuffs"),
          table(["Effect", "Type", "Covered", "Points"], r.effects.map((e) => [e.name, e.kind[0].toUpperCase() + e.kind.slice(1), covered(e), String(e.points)])),
        ]
      : []),
  );
}

// ---------------------------------------------------------------- who is where
const FILTERS = {
  "All players": () => true,
  "Both raids": (p) => p.both,
  "Eligible but only one / none": (p) => p.both_possible && !p.both,
  Unplaced: (p) => p.eligible && !p.placed,
  "Signed up for Onyxia, not in it": (p) => p.missed_onyxia,
  Unavailable: (p) => !p.eligible && !p.separate,
  "Signup conflicts": (p) => p.conflicts.length,
};

function drawPlayers() {
  if (!$("player-filter").options.length) $("player-filter").append(...options(Object.keys(FILTERS).map((f) => [f, f])));
  const words = $("player-search").value.toLowerCase();
  const people = data.players.filter((p) => p.name.toLowerCase().includes(words) && FILTERS[$("player-filter").value](p));
  const view = table(
    ["Player", ...data.days.map(([, day]) => day), "Both"],
    people.map((p) => [p.name, ...data.days.map(([key]) => p.nights[key] || ""), p.both ? "Yes" : p.both_possible ? "No" : "N/A"]),
  );
  view.querySelectorAll("tbody tr").forEach((row, i) => {
    if (people[i].both) row.className = "good";
    else if (people[i].eligible && !people[i].placed) row.className = "bad";
  });
  $("player-table").replaceChildren(el("p", { class: "muted" }, `${people.length} players`), view);
}

function drawWarnings() {
  $("signup-warnings").replaceChildren(
    ...(data.warnings.length ? data.warnings.map((w) => el("li", {}, w)) : [el("li", { class: "muted" }, "No signup warnings.")]),
  );
}

// ---------------------------------------------------------------- reports
const technical = () => $("report-mode").value === "technical";

async function drawReport() {
  $("report-text").textContent = await call("report", technical());
}

function showPlacement(c) {
  $("baseline-status").textContent = c.status;
  $("baseline-clear").disabled = !c.has_baseline;
  $("placement-text").textContent = c.text;
}

const drawPlacement = async () => showPlacement(await call("comparison"));

// ---------------------------------------------------------------- export
let picture = null; // {name, blob} on show
let asked = 0;

async function drawExport() {
  const e = await call("export");
  status(e.message || "Copy the message and the picture separately.");
  const picker = $("export-pick");
  if (!e.items.length) {
    $("export-body").hidden = true;
    $("export-note").textContent = "There are no scheduled raids to export.";
    return;
  }
  $("export-body").hidden = false;
  picker.replaceChildren(...options([...e.items.map((item, i) => [String(i), item.label]), ...(e.everything ? [["all", "All raids, picture only"]] : [])]));
  picker.value = "0";
  picker.onchange = async () => {
    const all = picker.value === "all";
    const item = all ? null : e.items[Number(picker.value)];
    $("export-note").textContent = all
      ? `No pings. Signed up but not rostered: ${e.unrostered}. Parse on file but no signup: ${e.no_signup}.`
      : item.without_id
        ? `${item.without_id} players have no verified Discord ID, so they are not pinged.`
        : "";
    $("export-messages").replaceChildren(
      ...(all
        ? []
        : item.messages.map((text, i) =>
            el(
              "div",
              { class: "message" },
              el("textarea", { readonly: "", rows: "7", "aria-label": "Discord message" }, text),
              el(
                "button",
                { type: "button", class: "primary", onclick: () => copyText(text, "Player pings copied. Paste them into Discord.") },
                item.messages.length > 1 ? `Copy message ${i + 1} of ${item.messages.length}` : "Copy message",
              ),
            ),
          )),
      ...(!all && !item.messages.length ? [el("p", {}, "Nobody in this raid has a verified Discord ID to ping.")] : []),
    );
    await showPicture(all ? null : Number(picker.value));
  };
  await picker.onchange();
}

async function showPicture(index) {
  const mine = ++asked;
  const image = $("export-image");
  image.classList.add("loading");
  const file = await fetchFile("file_image", index);
  if (mine !== asked) return;
  picture = file;
  if (image.src) URL.revokeObjectURL(image.src);
  image.src = URL.createObjectURL(file.blob);
  image.classList.remove("loading");
}

async function copyPicture() {
  try {
    await navigator.clipboard.write([new ClipboardItem({ "image/png": picture.blob })]);
    status("Picture copied. Paste it into Discord.");
  } catch {
    await tell("Could not copy the picture", "This browser doesn't allow it. Right-click the picture and choose Copy image, or use Save picture.");
  }
}

/** Post through Raid-Helper, with its Confirm / Cancel buttons. */
async function publish() {
  let o;
  try {
    o = await call("publish_options");
  } catch (e) {
    return tell("Publish to Raid-Helper", e.message);
  }
  const which = el("select", {}, ...options([["all", `All raids (${o.raids.length} announcements)`], ...o.raids.map((r, i) => [String(i), r.label])]));
  const channel = el("input", { type: "text", spellcheck: "false" });
  const key = el("input", { type: "password", autocomplete: "off", placeholder: o.has_key ? "Saved. Leave empty to use it" : "" });
  const ping = el("input", { type: "checkbox" });
  const preview = el("pre", { class: "tall" });
  which.onchange = () => {
    const one = o.raids[Number(which.value)];
    channel.disabled = !one;
    channel.value = one ? one.channel : "Each raid's own signup channel";
    preview.textContent = one ? one.preview : o.raids.map((r) => r.preview).join("\n\n");
  };
  which.onchange();
  const answer = await dialog(
    "Publish to Raid-Helper",
    [
      paragraph("Puts the roster in the event's composition and posts it with Confirm / Cancel buttons. Needs Raid-Helper Premium. Try one raid in a test channel first."),
      el("label", {}, "Raid", which),
      el("label", {}, "Channel name or ID", channel),
      ...(api.online ? [] : [el("label", {}, "Server API key (from /apikey)", key)]),
      el("label", { class: "check" }, ping, o.ping_label),
      el("details", {}, el("summary", {}, "Preview"), preview),
    ],
    { choices: [{ label: "Continue…", primary: true }] },
    { onsubmit: () => [which.value === "all" ? null : Number(which.value), channel.value, key.value, ping.checked] },
  );
  if (answer) await run("publish", ...answer);
}

// ---------------------------------------------------------------- buttons
for (const b of document.querySelectorAll("#roster-tabs button[data-tab]")) b.onclick = () => showTab(b.dataset.tab);
$("edit-rosters").onclick = () => api.show("editor");
$("player-search").oninput = $("player-filter").onchange = drawPlayers;
$("report-mode").onchange = drawReport;
$("report-copy").onclick = () => copyText($("report-text").textContent, "Report copied.");
$("report-save").onclick = () => download("file_report", technical());
$("baseline-save").onclick = async () => showPlacement(await call("set_baseline", true));
$("baseline-clear").onclick = async () => showPlacement(await call("set_baseline", false));
$("placement-copy").onclick = () => copyText($("placement-text").textContent, "Copied.");
$("copy-picture").onclick = copyPicture;
$("save-picture").onclick = () => download("file_image", $("export-pick").value === "all" ? null : Number($("export-pick").value));
$("publish").onclick = publish;
$("save-pictures").onclick = () => download("file_images");
$("save-sheet").onclick = () => download("file_spreadsheet");
