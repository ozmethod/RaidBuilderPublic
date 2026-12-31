// The Raid channels page: which Discord channels a week needs, their names and permissions.

import { api, call, run } from "./api.js";
import { $, button, el, options, status, tell } from "./ui.js";

const CHOICE = { "": "Default", allow: "Allow", deny: "Block" };
const NEXT = { "": "allow", allow: "deny", deny: "" };

let data = null;
let rights = null; // unsaved permissions, or null
let queue = Promise.resolve(); // changes are saved one after the other

export async function openPage() {
  data = await call("raid_channels", data?.week);
  draw();
}

/** Save a change and show what came of it. */
function save(change) {
  queue = queue
    .then(async () => {
      data = await call("save_channels", data.week, change);
      status("Saved.");
    })
    .catch((e) => tell("That was not saved", e.message))
    .then(draw);
  return queue;
}

const plan = () => Object.fromEntries(data.days.map((d, i) => [i, d.raids.map(({ raid, time }) => ({ raid, time }))]));

/** Change one day's raids, then save the week. */
function change(day, raids) {
  const next = plan();
  next[day] = raids.length === 1 && !raids[0].raid ? [] : raids;
  save({ plan: next });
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
  drawRights();
}

function drawDay(day, d) {
  const raids = day.raids.map(({ raid, time }) => ({ raid, time }));
  const set = (i, part) => change(d, raids.map((r, n) => (n === i ? { ...r, ...part } : r)));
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
    if (i) found.push(button("Remove", () => change(d, raids.filter((_, n) => n !== i)), { class: "small", "aria-label": `Remove ${which}` }));
    return el("div", { class: "tools" }, ...found);
  });
  const add = button("Add another raid", () => change(d, [...raids, { ...raids[raids.length - 1] }]), { class: "small", "aria-label": `Add another raid on ${day.name}` });
  const more = raids[0].raid && raids.length < data.most ? [add] : [];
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
  await save({ permissions: sent });
  if (rights === sent && data.permissions.every((r) => r.id in sent)) rights = null;
  drawRights();
};

// ---------------------------------------------------------------- the rest
$("channel-week").onchange = async (e) => {
  await queue;
  data.week = e.target.value;
  await openPage();
};
$("channel-reset").onclick = () => save({ plan: null });
$("channel-pattern").onchange = (e) => save({ pattern: e.target.value });
$("channel-category").onchange = (e) => save({ category: e.target.value });
$("discord-load").onclick = async () => {
  const done = await run("load_discord", $("discord-server").value, api.online ? "" : $("discord-token").value);
  if (done) $("discord-token").value = "";
  await openPage();
};
