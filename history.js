// The Attendance page: past weeks as they were exported.

import { call, run } from "./api.js";
import { $, el, options, table } from "./ui.js";

let week = null;
let entry = 0;
let data = null;

export async function openPage() {
  data = await call("attendance", week);
  week = data.week;
  if (!$("log-week").length) $("log-week").replaceChildren(...options(data.logs.weeks, data.logs.weeks[0][0]));
  if (!$("log-guild").value) $("log-guild").value = data.logs.guild;
  $("attendance-body").hidden = !data.weeks.length;
  $("attendance-empty").hidden = Boolean(data.weeks.length);
  $("attendance-summary").textContent = data.summary;
  $("attendance-week").replaceChildren(...options(data.weeks, week));
  entry = Math.min(entry, Math.max(0, data.entries.length - 1));
  draw();
}

function draw() {
  let day = null;
  const list = [];
  data.entries.forEach((e, i) => {
    if (e.date !== day) {
      day = e.date;
      const date = /^\d{4}-/.test(day) ? new Date(`${day}T12:00`).toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric" }) : day;
      list.push(el("h3", {}, date || "Whole week"));
    }
    const pick = () => {
      entry = i;
      draw();
    };
    list.push(el("button", { type: "button", class: i === entry ? "on" : "", onclick: pick }, el("span", {}, e.title), el("small", {}, e.count ?? String(e.people.length))));
  });
  $("attendance-list").replaceChildren(...list);
  const e = data.entries[entry];
  if (!e) return $("attendance-detail").replaceChildren();
  $("attendance-detail").replaceChildren(
    el("h2", {}, e.title),
    el("p", { class: "muted" }, e.note),
    ...(e.people.length ? [table(["Player", "Details"], e.people)] : []),
    ...(e.bench.length ? [el("h3", {}, "Bench for this event"), table(["Player", "Signup"], e.bench)] : []),
  );
}

async function updateFromLogs(...single) {
  const logWeek = $("log-week").value;
  const found = await run("find_logs", logWeek, $("log-guild").value, ...single);
  if (!found?.raids) return;
  const when = (ms) => new Date(ms).toLocaleString("en-US", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  $("log-found").replaceChildren(
    el("p", {}, found.message),
    ...found.raids.flatMap((r) => [el("h3", {}, `${when(r.start)} · ${r.title}`), ...r.lines.map((line) => el("p", {}, line))]),
    ...(found.skipped.length ? [el("h3", {}, "Logs left out"), ...found.skipped.map(([title, why]) => el("p", {}, `${title}: ${why}`))] : []),
  );
  if (found.raids.length) week = logWeek;
  $("log-single").value = "";
  await openPage();
}

$("log-find").onclick = () => updateFromLogs();
$("log-import").onclick = () => updateFromLogs($("log-single").value);
$("log-undo").onclick = async () => {
  if (!(await run("undo_logs", $("log-week").value))) return;
  $("log-found").replaceChildren();
  await openPage();
};

$("attendance-week").onchange = (e) => {
  week = e.target.value;
  entry = 0;
  openPage();
};
