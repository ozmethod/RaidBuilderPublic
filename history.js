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
    list.push(el("button", { type: "button", class: i === entry ? "on" : "", onclick: pick }, el("span", {}, e.title), el("small", {}, String(e.people.length))));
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

const day = (text) => new Date(`${text}T12:00`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });

/** The raids of the logs next to the week's roster, for the officer to approve. */
function showLogs(found, logWeek) {
  const when = (ms) => new Date(ms).toLocaleString("en-US", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  const counted = [];
  const choices = {};
  const parts = found.raids.flatMap((r, i) => {
    const box = el("input", { type: "checkbox", checked: true });
    counted.push(box);
    return [
      el("h3", {}, el("label", { class: "check" }, box, ` ${when(r.start)} · ${r.title}`)),
      ...r.lines.map((line) => el("p", {}, line)),
      ...r.missing.map(([uid, name, where]) => {
        if (where) return el("p", {}, `Not there: ${name}, who raided on ${day(where)}`);
        const choice = el("select", {}, ...options(found.choices, found.choices[0][0]));
        choices[`${i}:${uid}`] = choice;
        return el("label", { class: "row" }, `Not there: ${name}`, choice);
      }),
    ];
  });
  const approve = el("button", { type: "button", class: "primary", id: "log-approve" }, "Approve attendance");
  approve.onclick = async () => {
    const chosen = Object.fromEntries(Object.entries(choices).map(([key, box]) => [key, box.value]));
    const done = await run("approve_logs", logWeek, counted.map((box) => box.checked), chosen);
    if (!done) return;
    $("log-found").replaceChildren(el("p", {}, done.message));
    week = logWeek;
    await openPage();
  };
  $("log-found").replaceChildren(
    el("p", {}, found.message),
    ...parts,
    ...(found.left.length ? [el("h3", {}, "No log: these keep the exported roster"), el("p", {}, found.left.join(", "))] : []),
    ...(found.note ? [el("h3", {}, "No roster was recorded for this week"), el("p", {}, found.note)] : []),
    ...(found.skipped.length ? [el("h3", {}, "Logs left out"), ...found.skipped.map(([title, why]) => el("p", {}, `${title}: ${why}`))] : []),
    ...(parts.length ? [el("div", { class: "buttons" }, approve)] : []),
  );
}

$("log-find").onclick = async () => {
  const logWeek = $("log-week").value;
  const found = await run("find_logs", logWeek, $("log-guild").value);
  if (found?.raids) showLogs(found, logWeek);
};
$("log-undo").onclick = async () => (await run("undo_logs", $("log-week").value)) && openPage();

$("attendance-week").onchange = (e) => {
  week = e.target.value;
  entry = 0;
  openPage();
};
