// Small building blocks that every page uses.

export const $ = (id) => document.getElementById(id);
export const ROLE = { tank: "Tank", healer: "Healer", dps: "DPS" };
export const signed = (n) => (n < 0 ? "−" : "+") + Math.abs(n).toLocaleString("en-US");
export const title = (text) => text.replace(/\b\w/g, (c) => c.toUpperCase());

/** On owner.github.io/name, the public repository is owner/name. */
export function pageRepository({ hostname, pathname } = location) {
  const [owner, ...rest] = hostname.split(".");
  if (rest.join(".") !== "github.io") return "";
  return `${owner}/${pathname.split("/")[1] || hostname}`;
}

/** The day of a saved time as it is on this computer, such as 2026-12-30. */
export function localDay(time) {
  const d = new Date(time);
  return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, "0")).join("-");
}

/** An element with text or children. Text is never read as HTML. */
export function el(tag, attributes = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attributes)) {
    if (key === "class") node.className = value;
    else if (key.startsWith("on")) node.addEventListener(key.slice(2), value);
    else if (key in node && typeof value === "boolean") node[key] = value;
    else node.setAttribute(key, value);
  }
  node.append(...children);
  return node;
}

/** One of the role pictures defined in index.html. */
export function icon(name) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("aria-hidden", "true");
  const use = document.createElementNS("http://www.w3.org/2000/svg", "use");
  use.setAttribute("href", `#i-${name}`);
  svg.append(use);
  return svg;
}

export function status(text, problem = false) {
  $("status").textContent = text;
  $("status").classList.toggle("problem", problem);
}

/** A player's name, with RL after it for a raid lead. A long name is cut, never the RL. */
export const nameOf = (name, lead) => (lead ? el("b", { class: "lead" }, el("i", {}, name), el("em", {}, " · RL")) : el("b", {}, name));
export const button = (label, onclick, attributes = {}) => el("button", { type: "button", onclick, ...attributes }, label);

/** <option>s from [[value, label]]. */
export const options = (pairs, chosen) =>
  pairs.map(([value, label]) => el("option", { value, selected: value === chosen }, label));

/** A table from headings and rows of cells; a cell is text or an element. */
export function table(headings, rows, attributes = {}) {
  const row = (cells, tag) => el("tr", {}, ...cells.map((c) => el(tag, {}, c)));
  return el(
    "div",
    { class: "table" },
    el("table", attributes, el("thead", {}, row(headings, "th")), el("tbody", {}, ...rows.map((r) => row(r, "td")))),
  );
}

export async function copyText(text, done) {
  await navigator.clipboard.writeText(text);
  status(done);
}

// ---------------------------------------------------------------- dialogs
/** Show a dialog; resolves to the value of the button pressed, or null. */
export function dialog(title, body, buttons, { onsubmit, wide = false } = {}) {
  const box = $("dialog");
  closeMenu();
  return new Promise((resolve) => {
    let answer = null;
    const finish = (value) => {
      answer = value;
      box.close();
    };
    const cancel = buttons.cancel === null ? [] : [el("button", { type: "button", onclick: () => finish(null) }, buttons.cancel || "Cancel")];
    const choices = buttons.choices.map(({ label, value, primary }) =>
      el("button", { type: "button", class: primary ? "primary" : "", onclick: () => finish(onsubmit ? onsubmit() : value) }, label),
    );
    box.className = wide ? "wide" : "";
    box.replaceChildren(el("h2", {}, title), ...[body].flat(), el("div", { class: "choices" }, ...cancel, ...choices));
    box.onclose = () => resolve(answer);
    box.finish = finish;
    box.showModal();
  });
}

export const paragraph = (text) => el("div", { class: "text" }, text);

export function ask({ title, text, buttons }) {
  return dialog(title, paragraph(text), {
    choices: buttons.map((b) => ({ label: b.label, value: b.approval })),
  });
}

export const tell = (title, text) =>
  dialog(title, paragraph(text), { cancel: null, choices: [{ label: "OK", value: true, primary: true }] });

/** Ask for one line of text; resolves to it, or null. */
export async function askText(heading, text, { label, value = "", go = "Continue", type = "text" }) {
  const input = el("input", { type, value });
  input.addEventListener("keydown", (e) => e.key === "Enter" && $("dialog").finish(input.value));
  return dialog(heading, [paragraph(text), el("label", {}, label, input)], { choices: [{ label: go, primary: true }] }, {
    onsubmit: () => input.value,
  });
}

// ---------------------------------------------------------------- menus
export function openMenu(title, items, x, y) {
  const menu = $("menu");
  const button = ({ label, hint, run, sub }) => {
    const node = el("button", { type: "button", role: "menuitem" }, label, ...(hint || sub ? [el("small", {}, sub ? "▾" : hint)] : []));
    if (!sub) {
      node.onclick = () => {
        closeMenu();
        run();
      };
      return [node];
    }
    const inner = el("div", { class: "sub", hidden: true }, ...sub.flatMap(button));
    node.setAttribute("aria-expanded", "false");
    node.onclick = () => {
      inner.hidden = !inner.hidden;
      node.setAttribute("aria-expanded", String(!inner.hidden));
      place();
    };
    return [node, inner];
  };
  const place = () => {
    const { width, height } = menu.getBoundingClientRect();
    menu.style.left = `${Math.max(4, Math.min(x, innerWidth - width - 6))}px`;
    menu.style.top = `${Math.max(4, Math.min(y, innerHeight - height - 6))}px`;
  };
  menu.replaceChildren(el("p", {}, title), ...items.flatMap(button));
  menu.hidden = false;
  place();
  menu.querySelector("button")?.focus({ preventScroll: true });
}

export const closeMenu = () => ($("menu").hidden = true);

addEventListener("pointerdown", (e) => e.target.closest("#menu") || closeMenu());
addEventListener("keydown", (e) => {
  const menu = $("menu");
  if (menu.hidden) return;
  const buttons = [...menu.querySelectorAll("button")].filter((b) => b.offsetParent);
  const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
  if (step) {
    e.preventDefault();
    buttons[(buttons.indexOf(document.activeElement) + step + buttons.length) % buttons.length].focus();
  } else if (e.key === "Escape") closeMenu();
});
