// The Team rosters page, and the comparison of two rosters.

import { api, call, run } from "./api.js";
import { $, askText, copyText, dialog, el, options, pageRepository, status, table, tell } from "./ui.js";

let view = null;
let picked = null;
let week = null;
let filled = ""; // the saved team settings that the boxes show

// ---------------------------------------------------------------- comparing
const KINDS = { new: ["new to the roster", "in"], dropped: ["dropped", "out"], moved: ["moved to other raids", "moved"], adjusted: ["party or role changed", "role"] };
const MARK = { same: "", in: "+", out: "−", role: "~", open: "?" };

/** The whole comparison as one element, with its own "Changes only" box. */
function comparison(d) {
  const all = el("input", { type: "checkbox" });
  const place = el("div", {});
  const c = d.counts;
  const [old, now] = d.score;
  const chips = [
    ...Object.entries(KINDS).map(([kind, [text, colour]]) => el("span", { class: `chip ${colour}` }, `${c[kind]} ${text}`)),
    el("span", { class: "chip open-seat" }, `${c.open} open seat${c.open === 1 ? "" : "s"}${c.newly_open ? ` (${c.newly_open} new)` : ""}`),
    el("span", { class: "muted" }, `${c.unchanged} unchanged`),
  ];
  const line = (state, name, note) => el("li", { class: state }, el("i", {}, MARK[state]), el("b", {}, name), note);
  const buffs = (kind, heading) => [
    el("h3", {}, `${heading} gained and lost`),
    ...(d.buffs[kind].length ? [] : [el("p", { class: "muted" }, `No ${heading.toLowerCase()} gained or lost.`)]),
    ...d.buffs[kind].map((b) =>
      el(
        "div",
        { class: "change" },
        el("h4", {}, b.where),
        el("ul", {}, ...b.gained.map(([n, who]) => line("in", n, who.join(", "))), ...b.lost.map(([n, who]) => line("out", n, who.join(", ")))),
      ),
    ),
  ];
  const draw = () => {
    let hidden = 0;
    const raids = d.raids.flatMap((raid) => {
      const parties = raid.parties.flatMap(({ party, cells }) => {
        const shown = cells.filter((x) => all.checked || (x.state !== "same" && (x.state !== "open" || x.new)));
        hidden += cells.length - shown.length;
        if (!shown.length) return [];
        const rows = shown.map((x) => line(x.state, x.name, [x.role && x.role.toUpperCase() === "DPS" ? "DPS" : x.role, x.note].filter(Boolean).join(" · ")));
        return [el("div", { class: "change" }, el("h4", {}, `Party ${party}`), el("ul", {}, ...rows))];
      });
      return parties.length ? [el("h3", {}, raid.name), el("div", { class: "changes" }, ...parties)] : [];
    });
    const people = table(
      ["Player", "Change", "From", "To"],
      d.players.map((p) => [p.name, el("span", { class: `chip ${KINDS[p.kind][1]}` }, KINDS[p.kind][0]), p.before, p.after]),
    );
    place.replaceChildren(
      ...(raids.length ? raids : [el("p", {}, "No raid or party has changed.")]),
      ...(hidden ? [el("p", { class: "muted" }, `${hidden} unchanged seats hidden.`)] : []),
      ...buffs("raid", "Raid buffs"),
      ...buffs("party", "Party buffs"),
      ...d.single.map((text) => el("p", { class: "muted" }, text)),
      ...(d.players.length ? [el("h3", {}, "By player"), people] : []),
    );
  };
  all.onchange = draw;
  draw();
  const score = old == null || now == null ? "" : `Score ${old.toLocaleString("en-US")} → ${now.toLocaleString("en-US")} (${now < old ? "−" : "+"}${Math.abs(now - old).toLocaleString("en-US")})`;
  return el("div", { class: "comparison" }, el("div", { class: "chips" }, ...chips), el("div", { class: "checks" }, el("b", {}, score), el("label", {}, all, "Show unchanged seats too")), place);
}

/** What loading a roster would change; the officer accepts or not. */
api.review = ({ ask, review }) =>
  dialog(ask.title, [el("p", { class: "muted" }, `From “${review.before}” to “${review.after}”`), el("div", { class: "tall" }, comparison(review))], {
    choices: ask.buttons.map((b) => ({ label: b.label, value: b.approval, primary: true })),
  }, { wide: true });

const showComparison = (d) =>
  dialog("Compare rosters", [el("p", { class: "muted" }, `From “${d.before}” to “${d.after}”`), el("div", { class: "tall" }, comparison(d))], { cancel: "Close", choices: [] }, { wide: true });

async function compare() {
  try {
    const o = await call("compare_options", picked);
    const from = el("select", {}, ...options(o.labels.map((l) => [l, l]), o.before));
    const to = el("select", {}, ...options(o.labels.map((l) => [l, l]), o.after));
    const place = el("div", { class: "tall" });
    const draw = async () => place.replaceChildren(comparison(await call("compare", from.value, to.value)));
    const swap = el("button", { type: "button", onclick: () => ([from.value, to.value] = [to.value, from.value]) && draw() }, "Swap");
    from.onchange = to.onchange = draw;
    await draw();
    await dialog("Compare rosters", [el("div", { class: "pick" }, el("label", {}, "From", from), el("label", {}, "To", to), swap), place], { cancel: "Close", choices: [] }, { wide: true });
  } catch (e) {
    await tell("Compare rosters", e.message);
  }
}

// ---------------------------------------------------------------- the list
export async function openPage() {
  // First, as the list can't be read with an expired token, and the new one is entered here.
  if (!filled) fillSettings(await call("team_settings"));
  const found = await run("team_list", week, $("show-archived").checked);
  if (!found?.team) {
    if (!view) $("team-settings").open = true;
    return;
  }
  view = found.team;
  week = view.week;
  draw();
}

function draw() {
  const s = view.settings;
  $("team-where").textContent = s.ready ? `${s.name} · ${s.where}` : "Enter your name and where the team files are kept, below.";
  if (!s.ready) {
    $("team-settings").open = true;
    // Not while someone is already typing in one of the boxes.
    if (api.online && !$("team-code").value && !document.activeElement?.matches("input")) $("team-code").focus();
  }
  fillSettings(s);
  $("team-week").replaceChildren(...options(view.weeks, view.week));
  $("restore-week").hidden = !view.week_archived;
  if (!view.proposals.some((p) => p.name === picked)) picked = view.proposals[0]?.name ?? null;
  $("proposals").replaceChildren(
    ...view.proposals.map((p) =>
      el(
        "button",
        { type: "button", class: p.name === picked ? "on" : "", onclick: () => pick(p.name) },
        el("span", {}, el("small", {}, `${p.author} · ${p.when}`), (p.final ? "★ FINAL · " : "") + (p.note || "No note") + (p.complete ? "" : " (unfinished)")),
        el("b", {}, p.score.toLocaleString("en-US")),
      ),
    ),
    ...(view.proposals.length ? [] : [el("p", { class: "muted" }, "No rosters are shared for this week yet.")]),
  );
  status(view.unreadable ? `${view.unreadable} files could not be read.` : `${view.proposals.length} shared rosters${view.week ? ` for ${view.week}` : ""}.`);
  $("share-schedule").disabled = !view.has_schedule || !s.ready;
  $("compare").disabled = view.proposals.length + view.has_schedule < 2;
  $("last-changes").disabled = !view.has_last_changes;
  $("clear-final").disabled = !view.has_final;
  $("archive-old").disabled = !s.ready;
  for (const id of ["load-proposal", "mark-final"]) $(id).disabled = !picked;
  detail();
}

function pick(name) {
  picked = name;
  draw();
}

async function detail() {
  const mine = picked;
  if (!mine) return $("proposal-detail").replaceChildren(el("p", { class: "muted" }, "Select a roster."));
  const d = await call("team_detail", mine).catch((e) => ({ title: "", text: e.message }));
  if (mine === picked) $("proposal-detail").replaceChildren(el("h2", {}, d.title), el("pre", {}, d.text));
}

/** Change the team files, then read them again. */
async function change(name, ...args) {
  const done = await run(name, ...args);
  if (!done) return;
  const text = $("status").textContent;
  if (done.saved) [picked, week] = [done.saved, null];
  await openPage();
  if (text) status(text);
}

// ---------------------------------------------------------------- settings
const shown = {}; // what the page itself last put in each box

/** Show the saved settings, without touching a box that someone typed in.
 *
 * With `all` they are a team code's: they fill every box and count as typed, so that saved
 * settings that were still loading don't replace them. */
function fillSettings(s, all = false) {
  // Only when something was really saved, so typing is never overwritten.
  const now = JSON.stringify(s);
  if (!all) {
    if (now === filled) return;
    filled = now;
  }
  for (const key of ["name", "folder", "repo", "branch"]) {
    const box = $(`team-${key}`);
    if (all || box.value === (shown[key] ?? "")) box.value = s[key];
    if (!all) shown[key] = s[key];
  }
  if (all) $("team-token").value = "";
  $("team-token").placeholder = s.has_token ? "Saved. Leave empty to keep it" : "";
  const kept = api.online ? "github" : s.backend; // a page on the web cannot open folders
  if (all || !shown.backend || backend() === shown.backend) {
    for (const radio of document.querySelectorAll('[name="team-backend"]')) radio.checked = radio.value === kept;
  }
  if (!all) shown.backend = kept;
  showBackend();
}

const backend = () => document.querySelector('[name="team-backend"]:checked').value;

function showBackend() {
  $("team-folder-box").hidden = backend() !== "folder";
  $("team-github-box").hidden = backend() !== "github";
}

for (const radio of document.querySelectorAll('[name="team-backend"]')) radio.onchange = showBackend;
$("team-save").onclick = async () => {
  const value = (key) => $(`team-${key}`).value;
  const saved = await run("save_team_settings", value("name"), backend(), value("folder"), value("repo"), value("branch"), value("token"));
  if (!saved) return;
  $("team-settings").open = false;
  $("team-token").value = "";
  const { first } = api;
  api.first = false;
  if (first && !saved.notice) return api.show("setup");
  await openPage();
};
$("team-code-apply").onclick = async () => {
  try {
    const name = $("team-name").value;
    const s = await call("apply_team_code", $("team-code").value);
    $("team-code").value = "";
    fillSettings({ ...s, name: s.name || name }, true);
    status(`Team code applied. ${$("team-name").value ? "Click" : "Enter your name and click"} Save team settings.`);
    $($("team-name").value ? "team-save" : "team-name").focus();
  } catch (e) {
    await tell("Team code", e.message);
  }
};
$("team-code-copy").onclick = async () => {
  try {
    await copyText(await call("team_code"), "Team code copied. Send it privately: it lets people read and change the team's files.");
  } catch (e) {
    await tell("Team code", e.message);
  }
};

// ---------------------------------------------------------------- buttons
$("sign-out").onclick = async () => (await run("sign_out")) && location.reload();
$("team-week").onchange = (e) => {
  week = e.target.value;
  openPage();
};
$("show-archived").onchange = $("team-refresh").onclick = openPage;
$("share-schedule").onclick = async () => {
  const note = await askText("Share the current schedule", "Saves it as a proposal that your team can load and compare.", { label: "Note for your team (optional)", go: "Save proposal" });
  if (note !== null) await change("save_proposal", note);
};
$("load-proposal").onclick = () => run("load_proposal", picked);
$("mark-final").onclick = () => change("mark_final", picked);
$("clear-final").onclick = () => change("clear_final");
$("archive-old").onclick = () => change("archive_old");
$("restore-week").onclick = () => change("restore_week");
$("compare").onclick = compare;
$("last-changes").onclick = async () => showComparison(await call("last_change_view"));
$("open-file").onclick = () => $("picker").click();

// ---------------------------------------------------------------- the builder on GitHub
$("page-repo").value = pageRepository();
for (const [id, address] of [["builder-file", "new_file"], ["builder-secrets", "secrets"], ["builder-actions", "actions"]]) {
  $(id).onclick = async () => {
    try {
      const found = await call("builder_setup", $("page-repo").value);
      window.open(found[address], "_blank", "noopener");
    } catch (e) {
      await tell("Builder set-up", e.message);
    }
  };
}
$("builder-copy").onclick = async () => {
  try {
    await copyText((await call("builder_setup", $("page-repo").value)).workflow, "Copied. Paste it into .github/workflows/raid-builder.yml.");
  } catch (e) {
    await tell("Builder set-up", e.message);
  }
};
$("builder-test").onclick = () => run("test_builder");
