// The Raid channels page: which Discord channels a week needs, their names and permissions.

import { api, call, run, shareSoon } from "./api.js";
import { $, button, dialog, el, options, paragraph, status, tell } from "./ui.js";

const CHOICE = { "": "Default", allow: "Allow", deny: "Block" };
const NEXT = { "": "allow", allow: "deny", deny: "" };

let data = null;
let rights = null; // unsaved permissions, or null
let queue = Promise.resolve(); // changes are saved one after the other
let waiting = 0; // changes in the queue

export async function openPage() {
  data = await call("raid_channels", data?.week);
  draw();
}

/**
 * Save a change, made by `make` from what is saved by then; resolves to whether that worked.
 * Changes wait for each other, and the page is drawn anew after the last one.
 */
function save(make) {
  waiting += 1;
  const saved = queue.then(async () => {
    try {
      data = await call("save_channels", data.week, make());
      status("Saved.");
      shareSoon();
      return true;
    } catch (e) {
      await tell("That was not saved", e.message);
      return false;
    } finally {
      waiting -= 1;
      if (!waiting) draw();
    }
  });
  queue = saved;
  return saved;
}

const plan = () => Object.fromEntries(data.days.map((d, i) => [i, d.raids.map(({ raid, time }) => ({ raid, time }))]));

/** Change one day's raids: `edit` gets the day as it is when its turn comes. */
function change(day, edit) {
  return save(() => {
    const next = plan();
    next[day] = edit(next[day]);
    return { plan: next };
  });
}

function draw() {
  $("channel-week").replaceChildren(...options(data.weeks, data.week));
  $("channel-reset").disabled = !data.own;
  $("channel-copied").textContent = data.copied ? `Raids and times start as in ${data.copied}.` : "No earlier week is known yet, so the days start empty.";
  $("channel-days").replaceChildren(...data.days.map(drawDay));
  $("channel-category").replaceChildren(...options(data.categories, data.category));
  if (document.activeElement !== $("channel-pattern")) $("channel-pattern").value = data.pattern;
  if (document.activeElement !== $("discord-server")) $("discord-server").value = data.server;
  $("discord-token").placeholder = data.has_token ? "Saved on this computer" : "";
  $("discord-invite").hidden = !data.invite;
  $("discord-invite").querySelector("a").href = data.invite || "#";
  $("channel-create").textContent = `Create ${data.count} Discord ${data.count === 1 ? "channel" : "channels"}`;
  $("add-signups").disabled = !data.count;
  drawRights();
}

function drawDay(day, d) {
  const set = (i, part) => change(d, (raids) => raids.map((r, n) => (n === i ? { ...r, ...part } : r)));
  const rows = day.raids.map((r, i) => {
    const times = data.times.some(([t]) => t === r.time) ? data.times : [[r.time, r.time], ...data.times];
    const which = `${day.name}, raid ${i + 1}`;
    const found = [
      el("select", { "aria-label": which, onchange: (e) => set(i, { raid: e.target.value }) }, ...options([["", "No raid"], ...data.raids], r.raid)),
    ];
    if (r.raid) {
      found.push(
        el("select", { "aria-label": `${which}, start time`, onchange: (e) => set(i, { time: e.target.value }) }, ...options(times, r.time)),
        el("code", {}, `#${r.channel}`),
      );
    }
    if (r.changed) found.push(el("small", { class: "changed" }, "Changed from last week"));
    if (i) found.push(button("Remove", () => change(d, (raids) => raids.filter((_, n) => n !== i)), { class: "small", "aria-label": `Remove ${which}` }));
    return el("div", { class: "tools" }, ...found);
  });
  const add = button("Add another raid", () => change(d, (raids) => (raids.length < data.most ? [...raids, { ...raids[raids.length - 1] }] : raids)), { class: "small", "aria-label": `Add another raid on ${day.name}` });
  const more = day.raids[0].raid && day.raids.length < data.most ? [add] : [];
  return el("div", { class: "day" }, el("div", {}, el("b", {}, day.name), " ", el("span", { class: "muted" }, day.date)), el("div", { class: "day-raids" }, ...rows), ...more);
}

// ---------------------------------------------------------------- permissions
const chosen = () => rights || Object.fromEntries(data.permissions.map((r) => [r.id, r.rights]));

function edit(change) {
  rights = structuredClone(chosen());
  change(rights);
  drawRights();
}

function drawRights() {
  const names = new Map([...data.roles, ...data.permissions.map((r) => [r.id, r.name])]);
  const now = chosen();
  const row = ([id, set]) => {
    const name = names.get(id) || id;
    const cells = data.columns.map(([key, label]) => {
      const value = set[key] || "";
      const press = () => {
        edit((all) => (all[id][key] = NEXT[value]));
        $("channel-rights").querySelector(`[data-cell="${id} ${key}"]`)?.focus();
      };
      return el("td", {}, button(CHOICE[value], press, { class: `right ${value}`, "aria-label": `${name}, ${label}: ${CHOICE[value]}`, "data-cell": `${id} ${key}` }));
    });
    const remove = id === "everyone" ? "" : button("Remove", () => edit((all) => delete all[id]), { class: "small", "aria-label": `Remove ${name}` });
    return el("tr", {}, el("td", {}, name), ...cells, el("td", {}, remove));
  };
  const head = ["Role", ...data.columns.map(([, label]) => label), ""].map((t) => el("th", {}, t));
  $("channel-rights").replaceChildren(
    el("div", { class: "table" }, el("table", {}, el("thead", {}, el("tr", {}, ...head)), el("tbody", {}, ...Object.entries(now).map(row)))),
  );
  const free = [...names].filter(([id]) => !(id in now));
  $("channel-role").replaceChildren(...options(free));
  $("channel-role").hidden = $("channel-role-add").hidden = !free.length;
  $("channel-rights-save").disabled = !rights;
  $("channel-rights-state").textContent = rights
    ? "Changes not saved yet"
    : data.loaded
      ? ""
      : "Load your server's roles below to add them here.";
}

$("channel-role-add").onclick = () => edit((all) => (all[$("channel-role").value] = {}));
$("channel-rights-save").onclick = async () => {
  const sent = rights;
  if ((await save(() => ({ permissions: sent }))) && rights === sent) rights = null;
  drawRights();
};

// ---------------------------------------------------------------- signups
/** One raid in the dialog; `read` gives it back as the officer left it. */
function signupRow(row, channels) {
  const tick = el("input", { type: "checkbox", checked: !row.problem, "aria-label": `Post ${row.label}` });
  const channel = el("select", { onchange: () => (tick.checked = true) }, ...options([["", "Choose a channel…"], ...channels.map(([id, name]) => [id, `#${name}`])], row.channel));
  const name = el("input", { type: "text", value: row.title, maxlength: "200" });
  const text = el("textarea", { rows: "2" }, row.description);
  const node = el(
    "div",
    { class: "signup" },
    el("label", { class: "check" }, tick, el("b", {}, row.label)),
    ...(row.problem ? [el("small", { class: "changed" }, row.problem)] : []),
    el("label", { class: "row" }, "Channel ", channel),
    el("label", { class: "row" }, "Title ", name),
    el("label", { class: "row" }, "Text ", text),
    ...row.notes.map((note) => el("small", { class: "muted" }, note)),
  );
  return { node, tick, read: () => ({ ...row, channel: channel.value, title: name.value, description: text.value }) };
}

/** Why these signups can't be posted yet, or "". */
function signupProblem(rows) {
  if (!rows.length) return "Tick at least one signup.";
  const open = rows.find((r) => !r.channel || !r.title.trim());
  if (open) return `Choose a channel and enter a title for ${open.label}.`;
  return new Set(rows.map((r) => r.channel)).size < rows.length ? "Two signups are for the same channel. Choose another." : "";
}

$("add-signups").onclick = async () => {
  await queue;
  const found = (await run("signup_options", data.week))?.signups;
  if (!found) return;
  const rows = found.rows.map((r) => signupRow(r, found.channels));
  const body = [
    paragraph("Each ticked raid gets a new Raid-Helper signup in its channel, posted at once. Leader, template and settings are the ones of the last signup for that raid."),
    el("div", { class: "signups" }, ...rows.map((r) => r.node)),
  ];
  for (;;) {
    const ticked = await dialog("Add signups", body, { choices: [{ label: "Post signups", primary: true }] }, {
      wide: true,
      onsubmit: () => rows.filter((r) => r.tick.checked).map((r) => r.read()),
    });
    if (!ticked) return status("Nothing was posted.");
    const problem = signupProblem(ticked);
    if (!problem) return run("add_signups", ticked);
    await tell("Add signups", problem);
  }
};

// ---------------------------------------------------------------- the rest
$("channel-week").onchange = async (e) => {
  const week = e.target.value; // the box is drawn anew when a save ends
  await queue;
  data.week = week;
  await openPage();
};
$("channel-reset").onclick = () => save(() => ({ plan: null }));
$("channel-pattern").onchange = ({ target: { value } }) => save(() => ({ pattern: value }));
$("channel-category").onchange = ({ target: { value } }) => save(() => ({ category: value }));
$("discord-load").onclick = async () => {
  const done = await run("load_discord", $("discord-server").value, api.online ? "" : $("discord-token").value);
  if (done) $("discord-token").value = "";
  await openPage();
};
