// The Attendance page: past weeks as they were exported.

import { call } from "./api.js";
import { $, el, options, table } from "./ui.js";

let week = null;
let entry = 0;
let data = null;

export async function openPage() {
  data = await call("attendance", week);
  week = data.week;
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

$("attendance-week").onchange = (e) => {
  week = e.target.value;
  entry = 0;
  openPage();
};
