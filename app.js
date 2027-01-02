// Starts the page: finds out what it is connected to, and switches between the pages.

import { api, connect, flush, refreshOverview, resume, run } from "./api.js";
import * as channels from "./channels.js";
import * as editor from "./editor.js";
import * as history from "./history.js";
import * as players from "./players.js";
import * as rosters from "./rosters.js";
import { drawSetup } from "./setup.js";
import * as team from "./team.js";
import { $, el, status, tell } from "./ui.js";

const PAGES = { setup: {}, rosters, editor, team, channels, players, attendance: history, settings: {} };
let page = null;

/** Open one of the pages. With `forced`, the helper asked for it after doing something. */
api.show = async (name, forced = false) => {
  if (page === "players" && !forced && !(await players.mayLeave())) return;
  if (name !== page) status("");
  await flush().catch((e) => status(e.message, true));
  try {
    if (name === "editor") await editor.openPage();
  } catch (e) {
    return tell("Nothing to edit yet", e.message);
  }
  page = name;
  for (const b of document.querySelectorAll("#nav button")) {
    b.classList.toggle("on", b.dataset.page === name);
    if (b.dataset.page === name) b.setAttribute("aria-current", "page");
    else b.removeAttribute("aria-current");
  }
  for (const id of Object.keys(PAGES)) $(id).hidden = id !== name;
  if (name !== "editor") $("file").textContent = "";
  try {
    if (name !== "editor") await PAGES[name].openPage?.();
  } catch (e) {
    await tell("That didn't work", e.message);
  }
  if (location.hash !== `#${name}`) window.history.replaceState(null, "", `#${name}`);
};

api.changed = () => {
  const o = api.overview;
  $("version").textContent = o.version;
  $("share-problem").hidden = !o.share_problem;
  $("share-problem").textContent = o.share_problem || "";
  $("metrics").hidden = !o.metrics;
  $("metrics").replaceChildren(...(o.metrics || []).map(([label, value, split]) => el("div", {}, el("b", {}, value), el("span", {}, label), ...(split ? [el("span", {}, split)] : []))));
  $("nav").querySelector('[data-page="editor"]').disabled = !o.has_raids && !o.editing;
  $("edit-rosters").disabled = !o.has_raids;
  drawSetup();
};

for (const b of document.querySelectorAll("#nav button")) b.onclick = () => api.show(b.dataset.page);

// ---------------------------------------------------------------- opening roster files
async function openFile(file) {
  if (!file) return;
  await run("open_file", await file.text(), file.name);
}

$("picker").onchange = async (e) => {
  await openFile(e.target.files[0]);
  e.target.value = "";
};
$("sample").onclick = async () => run("open_file", await (await fetch("sample.json")).text(), "Sample week");
addEventListener("beforeunload", (e) => {
  // Online, the page has to stay open to receive what the builder makes.
  const waiting = api.online && document.body.classList.contains("working");
  if (waiting || editor.unsaved()) e.preventDefault();
});

const hasFile = (e) => [...(e.dataTransfer?.types || [])].includes("Files");
addEventListener("dragover", (e) => {
  if (!hasFile(e)) return;
  e.preventDefault();
  document.body.classList.add("file-over");
});
addEventListener("dragleave", (e) => e.relatedTarget || document.body.classList.remove("file-over"));
addEventListener("drop", (e) => {
  if (!hasFile(e)) return;
  e.preventDefault();
  document.body.classList.remove("file-over");
  if (document.body.dataset.ready) openFile(e.dataTransfer.files[0]);
});

// ---------------------------------------------------------------- starting
if (location.protocol === "file:") {
  $("loading").textContent =
    "Open this page with Start_Raid_Builder_Web.bat. Browsers don't let a page opened as a file load the roster code.";
} else {
  $("loading").textContent = "Loading. The first visit can take a little while.";
  try {
    await connect();
    document.body.classList.add("connected", api.online ? "online" : "local");
    await refreshOverview();
    const problem = api.overview.resume_problem;
    $("start").hidden = true;
    const wanted = location.hash.slice(1);
    const tab = document.querySelector(`#nav [data-page="${CSS.escape(wanted)}"]`);
    const usable = tab?.offsetParent && !tab.disabled;
    const fresh = api.online && !api.overview.team_ready; // nothing works before the team code
    api.first = fresh; // until the team settings are saved
    await api.show(fresh ? "team" : usable ? wanted : api.overview.has_raids ? "rosters" : "setup");
    document.body.dataset.ready = "yes";
    if (api.overview.task) resume(api.overview.task);
    else if (problem) tell("A job was not finished", problem);
  } catch (e) {
    $("loading").textContent = `Raid Builder Web could not start: ${e.message}`;
  }
}
