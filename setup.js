// The Setup and Settings pages. Boxes marked with data-setup are kept by the helper.

import { api, call, flush, run, setSetup } from "./api.js";
import { $, askText, button, dialog, el, options, pageRepository, paragraph, status, table, tell, title } from "./ui.js";

let drawn = false;

/** Fill every box from what the helper has, except the one being typed in. */
export function drawSetup() {
  const { setup, ...o } = api.overview;
  if (!drawn) drawOnce(o, setup);
  for (const box of document.querySelectorAll("[data-setup]")) {
    if (box === document.activeElement) continue;
    const { weight, minimum, role, limit } = box.dataset;
    const value = limit ? setup.limits[limit] : weight ? setup.weights[weight] : minimum ? setup.minimums[minimum][role] : setup[box.dataset.setup];
    if (box.type === "checkbox") box.checked = value;
    else box.value = value;
  }
  $("raiders").disabled = !setup.splits;
  for (const id of ["parse-target", "parse-night"]) $(id).disabled = !setup.parse;
  $("refresh-signups").disabled = $("load-comps").disabled = !setup.events.trim();
  $("pugs").replaceChildren(
    o.recruits.length
      ? table(
          ["Name", "Role", "Class / spec", "Available", ""],
          o.recruits.map((r) => [
            r.name,
            title(r.role),
            `${title(r.class)} / ${title(r.spec)}`,
            r.when,
            button("Remove", () => run("remove_recruit", r.name), { class: "small", "aria-label": `Remove ${r.name}` }),
          ]),
        )
      : el("p", { class: "muted" }, "No PUGs added."),
  );
  $("locks").hidden = !o.locks;
  $("locks").firstElementChild.textContent = `${o.locks}. They stay when you build again.`;
  for (const b of $("extra-raids").children) b.disabled = Boolean(o.why_not_calculate);
  $("extra-note").textContent = o.why_not_calculate ? `1 additional: ${o.why_not_calculate}` : "";
}

function drawOnce(o, setup) {
  const code = o.code_page || (pageRepository() && `https://github.com/${pageRepository()}`);
  $("code-line").hidden = !code;
  if (code) $("code-link").href = code;
  drawn = true;
  $("parse-target").append(...options(o.parse_targets));
  $("parse-night").append(...options([["best", "Best night (strongest raid)"], ["any", "First night it runs"], ...o.days]));
  $("extra-raids").append(
    ...o.core_raids.map(([type, name]) =>
      button(`1 additional ${name}`, () => run("calculate", type), {
        title: "Finds the fewest PUGs that make one more of this raid possible. Build a schedule first.",
      }),
    ),
  );
  $("find-raids").disabled = !o.find_enabled;
  $("weights").append(
    ...Object.entries(o.weight_labels).map(([key, label]) => {
      const box = el("input", { type: "text", inputmode: "numeric" });
      box.dataset.setup = "weights";
      box.dataset.weight = key;
      return el("label", { class: "row" }, label, box);
    }),
  );
  $("limits").append(
    ...o.raids.map(([type, name]) => {
      const box = el("input", { type: "text", inputmode: "numeric", maxlength: 2 });
      Object.assign(box.dataset, { setup: "limits", limit: type });
      return el("label", { class: "row" }, name, box);
    }),
  );
  const support = (key, role, label) => {
    const box = el("input", { type: "text", inputmode: "numeric", "aria-label": `${label}: minimum ${role.replace("_", " ")}` });
    Object.assign(box.dataset, { setup: "minimums", minimum: key, role });
    return box;
  };
  $("minimums").append(
    table(
      ["Raid", "Tanks", "Healers", "Flex tanks", "Flex healers"],
      Object.entries(o.minimum_labels).map(([key, label]) => [label, ...["tanks", "healers", "flex_tanks", "flex_healers"].map((role) => support(key, role, label))]),
    ),
  );
  for (const box of document.querySelectorAll("[data-setup]")) {
    const text = box.matches('textarea, input[type="text"]');
    box.addEventListener(text ? "input" : "change", () => {
      if (box.dataset.minimum) {
        const minimums = {};
        for (const b of document.querySelectorAll("[data-minimum]")) (minimums[b.dataset.minimum] ||= {})[b.dataset.role] = b.value.trim();
        setSetup("minimums", minimums);
      } else if (box.dataset.limit) {
        setSetup("limits", Object.fromEntries([...document.querySelectorAll("[data-limit]")].map((b) => [b.dataset.limit, b.value.trim()])));
      } else if (box.dataset.weight) {
        const weights = [...document.querySelectorAll("[data-weight]")].map((b) => [b.dataset.weight, b.value.trim()]);
        setSetup("weights", Object.fromEntries(weights));
      } else setSetup(box.dataset.setup, box.type === "checkbox" ? box.checked : box.value);
    });
  }
}

$("unlock-all").onclick = () => run("unlock_all");

async function clearEvents() {
  $("events").value = "";
  setSetup("events", "");
  await flush();
}

async function addPug() {
  const { specs, raids, days, recruits } = api.overview;
  const used = new Set(recruits.map((r) => r.name.toLowerCase()));
  let name = "PUG";
  for (let i = 2; used.has(name.toLowerCase()); i++) name = `PUG ${i}`;
  const who = el("input", { type: "text", value: name, maxlength: 40 });
  const role = el("select", {}, ...options([["tank", "Tank"], ["healer", "Healer"], ["dps", "DPS"]]));
  const spec = el("select", {});
  const fill = () =>
    spec.replaceChildren(
      ...options(Object.entries(specs[role.value]).flatMap(([c, all]) => all.map((s) => [`${c}|${s}`, `${title(c)} / ${title(s)}`]))),
    );
  role.onchange = fill;
  fill();
  const ticks = (pairs, on) =>
    pairs.map(([value, label]) => el("label", {}, el("input", { type: "checkbox", value, checked: on(value) }), label));
  const raidTicks = el("fieldset", { class: "checks" }, el("legend", {}, "Raids"), ...ticks(raids, (t) => t === "10"));
  const dayTicks = el("fieldset", { class: "checks" }, el("legend", {}, "Days"), ...ticks(days, () => true));
  const ticked = (box) => [...box.querySelectorAll("input:checked")].map((i) => i.value);
  const answer = await dialog(
    "Add PUG",
    [
      paragraph("A pretend player, to see what one more would make possible. PUGs are never pinged."),
      el("label", {}, "Name", who),
      el("label", {}, "Role", role),
      el("label", {}, "Class / spec", spec),
      raidTicks,
      dayTicks,
    ],
    { choices: [{ label: "Add PUG", primary: true }] },
    { onsubmit: () => [who.value, role.value, ...spec.value.split("|"), ticked(raidTicks), ticked(dayTicks)] },
  );
  if (answer) await run("add_recruit", ...answer);
}

async function findRaids() {
  let o;
  try {
    o = await call("find_options");
  } catch (e) {
    return tell("Find Raid Week", e.message);
  }
  const week = el("select", {}, ...options(o.weeks, o.week));
  const key = el("input", { type: "password", placeholder: o.has_key ? "Saved. Leave empty to keep it" : "", autocomplete: "off" });
  const server = el("input", { type: "text", value: o.server });
  const answer = await dialog(
    "Find Raid Week",
    [
      paragraph(`Lists your server's Raid-Helper events. ${api.online ? "The server ID is shared with your team." : "The key and server ID are saved on this computer."}`),
      el("label", {}, "Raid week", week),
      ...(api.online ? [] : [el("label", {}, "Server API key (from /apikey)", key)]),
      el("label", {}, "Discord server ID", server),
    ],
    { choices: [{ label: "Find raids", primary: true }] },
    { onsubmit: () => [week.value, key.value, server.value] },
  );
  const found = answer && (await run("find_raids", ...answer));
  if (!found) return;
  if (!found.found.length) return tell("Find Raid Week", "Raid-Helper has no events for this server in that week.");
  const rows = found.found.map((e) => {
    const box = el("input", { type: "checkbox", value: e.id, checked: e.suggested });
    const about = [e.channel && `#${e.channel}`, `${e.signups} signups`, e.rostered && "has a roster", e.problem].filter(Boolean).join(" · ");
    return el("label", { class: "tick" }, box, el("span", {}, `${e.date} · ${e.raid} · ${e.title}`, el("small", { class: "muted" }, about)));
  });
  const list = el("div", {}, ...rows);
  const ticked = () => found.found.filter((e, i) => rows[i].querySelector("input").checked);
  const asked = dialog("Use these events?", list, {
    choices: [
      { label: "Use them and load their rosters", value: "rosters" },
      { label: "Use ticked events", value: "events", primary: true },
    ],
  });
  // Loading rosters is only offered when a ticked event has one in Raid-Helper.
  const rosters = $("dialog").querySelector(".choices button:nth-last-child(2)");
  list.onchange = () => (rosters.hidden = !ticked().some((e) => e.rostered));
  list.onchange();
  const choice = await asked;
  if (!choice) return;
  const ids = ticked().map((e) => e.id);
  if ((await run("use_found", ids)) && choice === "rosters") await run("load_comps");
}

$("build").onclick = () => run("build");
$("cancel").onclick = () => call("cancel");
$("reset-week").onclick = () => run("reset_week");
$("clear-events").onclick = clearEvents;
$("refresh-signups").onclick = () => run("refresh_signups");
$("load-comps").onclick = () => run("load_comps");
$("find-raids").onclick = findRaids;
$("add-pug").onclick = addPug;
$("reset-settings").onclick = async () => {
  const go = await dialog("Reset settings?", paragraph("Every setting and scoring weight goes back to its default. The events and PUGs on Setup stay."), {
    choices: [{ label: "Reset settings", value: true }],
  });
  if (go) await run("reset_settings");
};
$("desktop-files").onchange = async (e) => {
  const files = [...e.target.files];
  const texts = Object.fromEntries(await Promise.all(files.map(async (f) => [f.name, await f.text()])));
  e.target.value = "";
  if (files.length) await run("import_texts", texts);
};
$("import-desktop").onclick = async () => {
  if (api.online) {
    const go = await dialog(
      "Bring over desktop data",
      paragraph("Choose player_profiles.json and attendance_history.json in the data folder of the desktop app. Your whole team gets them. It is a copy: later changes in one app don't show in the other."),
      { choices: [{ label: "Choose files…", value: true, primary: true }] },
    );
    if (go) $("desktop-files").click();
    return;
  }
  const folder = await askText(
    "Bring over desktop data",
    "Copies player profiles, relationships, parses, attendance, team settings and saved keys from the desktop app. " +
      "It is a copy: later changes in one app don't show in the other.",
    { label: "Folder of the desktop app (the one with a data folder in it)", go: "Copy" },
  );
  if (folder) await run("import_desktop", folder);
  else if (folder === "") status("Enter the folder to copy from.", true);
};
