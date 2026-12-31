// Talks to the Python code: the local helper (serve.py) when it is there, otherwise a copy that
// runs inside the browser ("online"), which leaves building, Raid-Helper and Warcraft Logs to
// GitHub's computers.

import { $, ask, dialog, el, paragraph, status, tell } from "./ui.js";

export const api = { online: false, overview: null, changed: () => {}, show: () => {}, review: null };

let send; // (name, args) => {ok} or {problem}
let getFile; // (name, args) => {name, blob}

async function post(kind, name, args) {
  let response;
  try {
    response = await fetch(`api/${kind}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Raid-Builder": "1" },
      body: JSON.stringify({ name, args }),
    });
  } catch {
    throw new Error("Raid Builder Web is not running. Start it again, then reload this page.");
  }
  return response;
}

function startWorker() {
  const waiting = new Map();
  let requests = 0;
  const worker = new Worker("worker.js", { type: "module" });
  const post = (name, args, file) =>
    new Promise((resolve, reject) => {
      waiting.set(++requests, { resolve, reject });
      worker.postMessage({ id: requests, name, args, file });
    });
  send = (name, args) => post(name, args, false);
  getFile = (name, args) => post(name, args, true);
  return new Promise((resolve, reject) => {
    worker.onmessage = ({ data }) => {
      if (data.ready) return resolve();
      if (data.failed) return reject(new Error(data.failed));
      const { resolve: done, reject: fail } = waiting.get(data.id);
      waiting.delete(data.id);
      if (data.crash) fail(new Error(`Something went wrong: ${data.crash.trim().split("\n").pop()}`));
      else done(data.answer);
    };
    worker.onerror = (e) => {
      reject(new Error(e.message || "unknown error"));
      // After the start: nothing more will be answered.
      const stopped = () => new Error(`This page stopped working (${e.message || "unknown error"}). Reload it to go on.`);
      for (const { reject: fail } of waiting.values()) fail(stopped());
      waiting.clear();
      send = getFile = async () => {
        throw stopped();
      };
    };
  });
}

export async function connect() {
  const hello = await fetch("api/hello").catch(() => null);
  api.online = !hello?.ok;
  if (api.online) return startWorker();
  send = async (name, args) => (await post("call", name, args)).json();
  getFile = async (name, args) => {
    const response = await post("file", name, args);
    if (!response.ok) throw new Error((await response.json()).problem);
    return { name: response.headers.get("X-File-Name"), blob: await response.blob() };
  };
}

/** One request. Throws an Error with the explanation when the answer is a problem. */
export async function call(name, ...args) {
  const { ok, problem } = await send(name, args);
  if (problem !== undefined) throw new Error(problem);
  return ok;
}

export const act = (action, args, approvals) => call("act", action, args, approvals);

// ---------------------------------------------------------------- changes to the setup
const pending = {};
let timer;

/** Remember a setting soon; several quick changes are sent together. */
export function setSetup(key, value) {
  pending[key] = value;
  clearTimeout(timer);
  timer = setTimeout(() => flush().catch((e) => status(e.message, true)), 400);
}

export async function flush() {
  clearTimeout(timer);
  if (!Object.keys(pending).length) return;
  const changes = { ...pending };
  for (const key of Object.keys(changes)) delete pending[key];
  api.overview = await call("save_setup", changes);
  api.changed();
  shareSoon();
}

// ---------------------------------------------------------------- sharing small changes
const SHARE_PAUSE = 10000;
let sharing = null;

/** Online: put quick changes in the team's repository together, once there are no more. */
export function shareSoon() {
  if (!api.online) return;
  clearTimeout(sharing);
  sharing = setTimeout(shareNow, SHARE_PAUSE);
}

function shareNow() {
  clearTimeout(sharing);
  sharing = null;
  call("share_now").then(refreshOverview, () => {}); // a problem is shown on the page
}

addEventListener("visibilitychange", () => document.hidden && sharing && shareNow());

export async function refreshOverview() {
  api.overview = await call("overview");
  api.changed();
}

// ---------------------------------------------------------------- jobs, questions and results
async function follow(task) {
  const bar = $("progress");
  $("job").hidden = false;
  document.body.classList.add("working");
  try {
    for (let i = 0; ; i++) {
      const p = await call("progress", task);
      if (p.outcome) return p.outcome;
      const time = `${String(Math.floor(p.seconds / 60)).padStart(2, "0")}:${String(p.seconds % 60).padStart(2, "0")}`;
      $("job-text").textContent = `${p.label}${p.total ? ` (${p.completed}/${p.total})` : ""}`;
      $("job-time").textContent = time;
      if (p.total) {
        bar.max = p.total;
        bar.value = p.completed;
      } else bar.removeAttribute("value");
      await new Promise((r) => setTimeout(r, i < 5 ? 80 : 400));
    }
  } finally {
    $("job").hidden = true;
    document.body.classList.remove("working");
  }
}

/** Ask which raid each unclear event is for; resolves to {event id: raid} or null. */
function chooseRaids({ events, raids }) {
  const picks = events.map((event) => {
    const select = el("select", {}, el("option", { value: "" }, "Choose…"), ...raids.map(([v, l]) => el("option", { value: v }, l)));
    const about = [event.date, event.channel && `#${event.channel}`, event.description].filter(Boolean).join(" · ");
    return { id: event.id, select, row: el("label", {}, event.title || event.id, el("small", { class: "muted" }, about), select) };
  });
  return dialog(
    "Which raid is this?",
    [paragraph("The event doesn't say which raid it is for."), ...picks.map((p) => p.row)],
    { choices: [{ label: "Continue", primary: true }] },
    { onsubmit: () => Object.fromEntries(picks.map((p) => [p.id, p.select.value])) },
  );
}

/** Do something that may take a while or ask questions. Resolves to what came out, or null. */
export function run(name, ...args) {
  return finish(async () => {
    await flush();
    // Online, even short requests may wait for GitHub.
    if (api.online) status("Working…");
    return call(name, ...args);
  });
}

/** Pick a job up again after the page was reloaded. */
export const resume = (task) => finish(async () => ({ task }));

async function finish(start) {
  try {
    let outcome = await start();
    for (;;) {
      if (outcome.task) outcome = await follow(outcome.task);
      else if (outcome.problem) throw new Error(outcome.problem);
      else if (outcome.choose_raids) {
        const choices = await chooseRaids(outcome.choose_raids);
        if (!choices || Object.values(choices).includes("")) {
          status("Cancelled: no raid was chosen. Nothing was changed.");
          return null;
        }
        outcome = await call("choose_raids", choices);
      } else if (outcome.ask) {
        const picked = outcome.review ? await api.review(outcome) : await ask(outcome.ask);
        if (picked === null) {
          status("Nothing was changed.");
          return null;
        }
        outcome = await call("answer", outcome.ask.id, picked);
      } else break;
    }
    if (api.online) status("");
    await refreshOverview();
    if (outcome.view) await api.show(outcome.view, true);
    if (outcome.message) status(outcome.message);
    if (outcome.notice) await tell(outcome.notice.title, outcome.notice.text);
    return outcome;
  } catch (e) {
    status(e.message.split("\n")[0], true);
    await refreshOverview().catch(() => {});
    await tell("That didn't work", e.message);
    return null;
  }
}

// ---------------------------------------------------------------- files
export function saveBlob(blob, name) {
  const link = el("a", { href: URL.createObjectURL(blob), download: name });
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10000);
}

export const fetchFile = (name, ...args) => getFile(name, args);

export async function download(name, ...args) {
  try {
    const file = await fetchFile(name, ...args);
    saveBlob(file.blob, file.name);
    status(`Saved ${file.name} to your downloads.`);
  } catch (e) {
    await tell("Could not save the file", e.message);
  }
}
