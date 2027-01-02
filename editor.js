// The roster editor: draws the board and turns clicks and drags into requests.
// Every rule, score and warning comes from the Python code.

import { act as send, api, call, download, run } from "./api.js";
import { $, ROLE, ask, closeMenu, dialog, el, icon, nameOf, openMenu, paragraph, signed, status } from "./ui.js";

const HINT = matchMedia("(pointer: coarse)").matches
  ? "Hold a player to pick them up. Hold and let go for more choices."
  : "Drag onto a player to swap, or an open seat to move. Drag onto the bench to take someone out. Right-click for more.";

let state = null; // what the roster code last described
let selected = null; // {id, party}
let busy = false;

/** Whether closing the page would lose edits: online, nothing outside it remembers them. */
export const unsaved = () => api.online && Boolean(state?.changed);
const showing = () => state && !$("editor").hidden;

/** Do something to the roster, asking the officer whatever the rules need answered. */
async function act(action, args = {}, declined = "Nothing changed.") {
  if (busy) return false;
  busy = true;
  document.body.ariaBusy = "true";
  const approvals = [];
  try {
    for (;;) {
      const ok = await send(action, args, approvals);
      if (ok.error) {
        status(ok.error, true);
        return false;
      }
      if (ok.ask) {
        const approval = await ask(ok.ask);
        if (approval === null) {
          status(declined);
          return false;
        }
        approvals.push(approval);
        continue;
      }
      state = ok.state;
      status(ok.message || HINT);
      return true;
    }
  } catch (e) {
    status(e.message, true);
    return false;
  } finally {
    busy = false;
    draw();
    document.body.ariaBusy = null;
  }
}

/** Show a roster that was just opened. */
async function show(opened) {
  state = opened;
  selected = null;
  if ($("incomplete").checked && !state.incomplete_shown) await act("show_incomplete", { show: true });
  status(HINT);
  draw();
}

/** The editor page, on the current schedule. */
export async function openPage() {
  await show(await call("edit"));
}

// ---------------------------------------------------------------- sharing and discarding
async function saveProposal() {
  const note = el("input", { type: "text", maxlength: 200 });
  const body = [
    paragraph("Shares this draft with your team. Your own schedule does not change."),
    el("label", {}, "Note for your team (optional)", note),
  ];
  const answer = await dialog("Save proposal", body, { choices: [{ label: "Save proposal", primary: true }] }, {
    onsubmit: () => ({ note: note.value }),
  });
  if (answer) await run("save_proposal", answer.note, true);
}

async function discard() {
  if (state.changed) {
    const go = await dialog("Discard your edits?", paragraph("The schedule stays as it was before you edited it."), {
      choices: [{ label: "Discard edits", value: true }],
    });
    if (!go) return;
  }
  await finish("discard_edit");
}

// ---------------------------------------------------------------- drawing
function card(player, party) {
  const name = (player.unsigned ? "! " : "") + player.name;
  const node = el(
    "button",
    { type: "button", class: "card", title: `${player.name}, ${player.spec} ${player.cls}${player.lead ? ", raid lead" : ""}${player.flex.map((k) => `, flex ${k}`).join("")}${player.unsigned ? ", no signup" : ""}` },
    icon(player.icon),
    nameOf(name, player.lead),
    el("span", {}, `${ROLE[player.role] || player.role}${player.flex.length ? " (flex)" : ""} · ${player.spec}`),
    ...(player.locked ? [el("i", { class: "lock", title: "Locked: the next build keeps this spot" }, icon("lock"))] : []),
  );
  if (/^[a-z]+$/.test(player.cls)) node.classList.add(player.cls);
  node.dataset.id = player.id;
  node.dataset.party = party;
  if (selected && selected.id === player.id && selected.party === party) node.classList.add("selected");
  return node;
}

/** A raid, marked with its day: raids of several nights share a row. */
function drawRaid(raid, night) {
  const parties = raid.parties.map((party) => {
    const seats = party.players.map((p) => card(p, party.key));
    for (let i = 0; i < party.open; i++) seats.push(el("div", { class: "open" }, "+  Open seat"));
    const node = el("div", { class: "party" }, el("h4", {}, `Party ${party.number}`), ...seats);
    node.dataset.party = party.key;
    return node;
  });
  const count = { 4: " four", 8: " eight" }[parties.length] || "";
  const name = `${raid.incomplete ? "Incomplete · " : ""}${raid.day} · ${raid.title}${raid.parse ? " · Parse Night" : ""}`;
  const node = el(
    "section",
    { class: `raid${count}${raid.incomplete ? " incomplete" : ""}` },
    el("h3", {}, el("span", { class: "long", title: name }, el("em", {}, raid.incomplete ? `Incomplete · ${raid.day}` : raid.day), ` · ${raid.title}${raid.parse ? " ★" : ""}`),
      el("span", { class: "short", title: name }, el("em", {}, raid.short[0]), ` · ${raid.short[1]}${raid.parse ? " ★" : ""}`), el("b", {}, `${raid.filled}/${raid.size}`)),
    el("div", { class: "parties" }, ...parties),
  );
  node.dataset.raid = raid.id;
  node.dataset.night = night;
  return node;
}

/** The raid's letter: in its color for a raid they are in, white for one they could join. */
const badge = ([type, letter, group, state]) => el("i", { class: `badge is-${state} raid-${type}` }, letter, ...(group ? [el("small", {}, group)] : []));

const benchOff = new Set(); // the bench filters that are off, by key

/** A role's picture, a raid's letter or a day; off hides the players who can only do that. */
function benchFilter([key, name, kind]) {
  const on = !benchOff.has(key);
  const picture = { tank: "tank", healer: "healer", melee: "melee", ranged: "caster" }[key];
  const onclick = () => {
    if (!benchOff.delete(key)) benchOff.add(key);
    draw();
    $("bench-filters").querySelector(`[data-key="${key}"]`)?.focus();
  };
  const node = el("button", { type: "button", class: { raid: `raid-${key}`, night: "day-filter" }[kind] || "", title: `${name}: ${on ? "shown" : "hidden"} on the bench`, onclick }, picture ? icon(picture) : kind === "night" ? name.slice(0, 3) : name[0]);
  node.setAttribute("aria-label", name);
  node.setAttribute("aria-pressed", on);
  node.dataset.key = key;
  return node;
}

/** One list for all nights: who could still take a raid, and what they can do each night. */
function drawBench({ key, title, nights, filters, players: everyone }) {
  // Shown with a role, a raid and a day that are on, together. A day that is off has no column.
  const days = filters.filter(([, , kind]) => kind === "night").map(([n]) => !benchOff.has(n));
  const shownDay = (_, i) => days[i];
  nights = nights.filter(shownDay);
  const players = benchOff.size ? everyone.filter((p) => p.uses.some((use) => !use.some((k) => benchOff.has(k)))) : everyone;
  const row = (night) => el("div", {}, ...filters.filter(([, , kind]) => (kind === "night") === night).map(benchFilter));
  $("bench-filters").replaceChildren(row(false), row(true));
  const rows = players.map((p) =>
    el("tr", {}, el("td", {}, card(p, key)), ...p.cells.filter(shownDay).map(([kind, text, badges]) => el("td", { title: text }, ...badges.map(badge), kind === "absent" ? "✕" : ""))),
  );
  const bench = $("bench");
  const top = bench.scrollTop;
  bench.dataset.party = key;
  $("bench-title").textContent = players.length < everyone.length ? `Bench · ${players.length} of ${everyone.length} shown` : title;
  // As wide as the days need: a day with Hyjal and Onyxia has two badges side by side.
  const most = days.map((_, i) => Math.max(1, ...everyone.map((p) => p.cells[i][2].length))).filter(shownDay);
  $("editor").style.setProperty("--days", `${most.reduce((sum, n) => sum + n * 26 + 14, 0)}px`);
  $("editor").classList.toggle("no-bench", $("hide-bench").checked);
  bench.replaceChildren(
    rows.length
      ? el("table", {}, el("thead", {}, el("tr", {}, ...["Player", ...nights].map((n) => el("th", {}, n)))), el("tbody", {}, ...rows))
      : el("p", { class: "muted empty" }, everyone.length ? "Nobody matches the filters above." : "Nobody is waiting for a raid. Drop a player here to take them out of theirs."),
  );
  bench.scrollTop = top;
}

function draw() {
  if (!state) return;
  const board = $("board");
  const focused = document.activeElement?.closest?.(".card")?.dataset;
  const [top, left] = [board.scrollTop, board.scrollLeft];
  // By type rather than by night, so that three Barrows or two Hyjals fill a row.
  const types = state.types
    .map((t) => state.nights.flatMap((night) => night.raids.filter((r) => r.type === t.key).map((r) => drawRaid(r, night.key))))
    .filter((raids) => raids.length);
  const size = (raids) => (raids[0].querySelectorAll(".party").length <= 2 ? "small" : raids[0].querySelectorAll(".party").length <= 6 ? "medium" : "large");
  board.replaceChildren(...types.map((raids) => el("div", { class: `raids ${size(raids)}` }, ...raids)));
  if (!types.length) {
    board.append(el("p", {}, state.types.every((t) => t.shown) ? "No night has a scheduled raid." : "No raids to show. Tick a raid above."));
  }
  drawBench(state.bench);
  board.scrollTop = top;
  board.scrollLeft = left;
  if (focused) findCard(focused.id, focused.party)?.focus({ preventScroll: true });

  const boxes = state.types.map((t) =>
    el("label", {}, el("input", { type: "checkbox", value: t.key, checked: t.shown, onchange: showTypes }), t.name),
  );
  $("types").replaceChildren(el("span", { class: "muted" }, "Show"), ...boxes);
  $("incomplete").checked = state.incomplete_shown;

  $("score").textContent = state.score.toLocaleString("en-US");
  $("change").textContent = `${signed(state.change)} vs starting roster. Raid buff points: ${signed(state.buff_change)}`;
  $("boss-dps").replaceChildren(...state.dps.map(([name, text]) => el("li", {}, `${name}: ${text}`)));
  $("undo").disabled = !state.can_undo;
  $("reset").disabled = !state.changed;
  const { name = "", note, week } = state.file;
  const waiting = state.changed ? " · not applied" : "";
  $("file").textContent = `${note || name}${week ? ` · week of ${week}` : ""}${waiting}`;
  $("file").title = name;

  const warnings = state.warnings.length ? state.warnings : ["No role shortages or raids that are not full."];
  $("warnings").replaceChildren(...warnings.map((w) => el("li", {}, w)));
  const log = state.log.map(({ note: text, change, reasons }) =>
    el(
      "li",
      {},
      el("b", { class: change > 0 ? "up" : "down" }, signed(change)),
      ` ${text}`,
      ...(reasons.length ? [el("ul", {}, ...reasons.map(([points, why]) => el("li", {}, `${signed(points)} ${why}`)))] : []),
    ),
  );
  $("log").replaceChildren(...(log.length ? log : [el("li", { class: "muted" }, "No score changes yet.")]));
  $("log").scrollTop = 0;
  const count = state.warnings.length;
  $("brief").dataset.text = `Score ${$("score").textContent} (${signed(state.change)}) · ${count || "no"} warning${count === 1 ? "" : "s"}`;
  showDetails();
  drawSelected();
}

/** The details along the bottom can be hidden; the buttons stay, with the score in one line. */
const DETAILS = "raid-builder-hide-details";
let detailsHidden = false;
try {
  detailsHidden = localStorage.getItem(DETAILS) === "yes";
} catch {
  // Not remembered without storage.
}

function showDetails() {
  document.querySelector("aside").classList.toggle("closed", detailsHidden);
  $("details").textContent = detailsHidden ? "▸ Show details" : "▾ Hide details";
  $("details").setAttribute("aria-expanded", !detailsHidden);
  $("brief").textContent = detailsHidden ? $("brief").dataset.text || "" : "";
}

$("details").onclick = () => {
  detailsHidden = !detailsHidden;
  try {
    localStorage.setItem(DETAILS, detailsHidden ? "yes" : "no");
  } catch {
    // Not remembered without storage.
  }
  showDetails();
};

const findCard = (id, party) =>
  [...document.querySelectorAll("#board .card, #editor:not(.no-bench) #bench .card")].find((c) => c.dataset.id === id && c.dataset.party === party);

async function drawSelected() {
  const place = $("selected");
  if (selected && !findCard(selected.id, selected.party)) selected = null;
  if (!selected) {
    place.replaceChildren(el("p", { class: "muted" }, "Select a player."));
    return;
  }
  const mine = selected;
  const ok = await call("player_menu", mine.id, mine.party).catch(() => null);
  if (!ok || selected !== mine) return;
  const roles = ok.roles.map((r) => el("option", { value: r, selected: r === ok.role }, ROLE[r]));
  const change = async (e) => {
    await act("role", { player: mine.id, party: mine.party, role: e.target.value }, "Role not changed.");
  };
  place.replaceChildren(
    el("b", {}, ok.name),
    ...ok.details.map((d) => el("p", { class: "muted" }, d)),
    ...(roles.length ? [el("label", {}, "Role", el("select", { onchange: change }, ...roles))] : [el("p", { class: "muted" }, "Benched")]),
    el("button", { type: "button", onclick: () => pickDestination(mine) }, "Move / swap…"),
    el("button", { type: "button", onclick: (e) => playerMenu(mine, e.clientX || 60, e.clientY || 60) }, "More…"),
  );
}

function select(node) {
  selected = node ? { id: node.dataset.id, party: node.dataset.party } : null;
  for (const c of document.querySelectorAll(".card.selected")) c.classList.remove("selected");
  node?.classList.add("selected");
  drawSelected();
}

// ---------------------------------------------------------------- moving
async function move(source, party, swap = null) {
  if (source.party === party && (!swap || swap === source.id)) return;
  if (isBench(source.party) && isBench(party)) return status("That player is already on the bench.", true);
  const args = { player: source.id, source: source.party, target: party, swap };
  if (await act("move", args, "Move cancelled. Roster unchanged.")) {
    selected = { id: source.id, party };
    draw();
  }
}

const isBench = (party) => party.endsWith("||");

async function pickDestination(source) {
  const options = [];
  for (const night of state.nights) {
    for (const raid of night.raids) {
      for (const party of raid.parties) {
        const place = `${night.name} / ${raid.name} / Party ${party.number}`;
        if (party.open && party.key !== source.party) options.push([`${place}, open seat`, party.key, null]);
        for (const p of party.players) if (p.id !== source.id) options.push([`${place}, swap with ${p.name}`, party.key, p.id]);
      }
    }
    if (isBench(source.party) || !source.party.startsWith(`${night.key}|`)) continue;
    options.unshift(["Bench", state.bench.key, null]);
    for (const p of state.bench.players) options.push([`Bench, swap with ${p.name}`, state.bench.key, p.id]);
  }
  const list = el("div", { class: "list" });
  const search = el("input", { type: "search", placeholder: "Type a player, raid or day", "aria-label": "Search" });
  const fill = () => {
    const words = search.value.toLowerCase().split(/\s+/);
    const found = options.filter(([label]) => words.every((w) => label.toLowerCase().includes(w)));
    list.replaceChildren(
      ...found.map((o) => el("button", { type: "button", onclick: () => $("dialog").finish(o) }, o[0])),
    );
  };
  search.oninput = fill;
  fill();
  const choice = await dialog("Move or swap player", [search, list], { choices: [] });
  if (choice) await move(source, choice[1], choice[2]);
}

// ---------------------------------------------------------------- right-click menus
async function playerMenu(player, x, y) {
  const ok = await call("player_menu", player.id, player.party).catch(() => null);
  if (!ok) return;
  const items = [];
  if (!isBench(player.party)) {
    items.push({ label: "Bench", run: () => move(player, state.bench.key) });
    if (ok.specs.length > 1) {
      items.push({
        label: "Change spec",
        sub: ok.specs.map((s) => ({
          label: `${s.current ? "✓ " : ""}${s.spec.replace(/\b\w/g, (c) => c.toUpperCase())} (${ROLE[s.role]})`,
          hint: s.signed ? "signed up" : "",
          run: () => s.current || act("spec", { player: player.id, party: player.party, role: s.role, spec: s.spec }, "Spec not changed."),
        })),
      });
    }
  }
  if (!isBench(player.party)) {
    const [night, raid] = player.party.split("|");
    items.push({ label: ok.locked ? "Unlock this spot" : "Lock this spot", run: () => act("lock", { night, raid, on: !ok.locked, player: player.id }) });
  }
  items.push({ label: "Move / swap…", run: () => pickDestination(player) });
  openMenu(ok.name, items, x, y);
}

async function raidMenu(night, raid, x, y) {
  const ok = await call("raid_menu", night, raid).catch(() => null);
  if (!ok) return;
  const nights = ok.nights.map((n) => ({
    label: n.day,
    hint: `${n.signed} of ${ok.size} signed up`,
    run: () => act("move_raid", { night, raid, to: n.key }, "Raid not moved."),
  }));
  const items = [
    { label: "Move to another night", sub: nights },
    ...(ok.locked < ok.size ? [{ label: "Lock all spots", run: () => act("lock", { night, raid, on: true }) }] : []),
    ...(ok.locked ? [{ label: "Unlock all spots", run: () => act("lock", { night, raid, on: false }) }] : []),
    { label: "Delete raid", run: () => act("delete_raid", { night, raid }, "Raid not deleted.") },
  ];
  openMenu(ok.title, items, x, y);
}

function menuAt(target, x, y) {
  const player = target.closest(".card");
  if (player) {
    select(player);
    return playerMenu(selected, x, y);
  }
  const raid = target.closest(".raid");
  if (raid) return raidMenu(raid.dataset.night, raid.dataset.raid, x, y);
}

const both = (kind, react) => [$("board"), $("bench")].forEach((place) => place.addEventListener(kind, react));

both("contextmenu", (e) => {
  if (!e.target.closest(".card, .raid")) return;
  e.preventDefault();
  if (press?.touch) return; // a long press opens it when the finger lifts
  const box = e.target.getBoundingClientRect();
  menuAt(e.target, e.clientX || box.left + 20, e.clientY || box.top + 20);
});
addEventListener("keydown", (e) => {
  const undo = (e.ctrlKey || e.metaKey) && e.key === "z" && !e.target.matches("input, textarea");
  if (undo && $("menu").hidden && showing() && state.can_undo) act("undo");
});

// ---------------------------------------------------------------- dragging
let press = null; // {node, x, y, touch, ghost, target, held}

both("pointerdown", (e) => {
  const node = e.target.closest(".card");
  if (!node || e.button !== 0 || busy) return;
  const touch = e.pointerType !== "mouse";
  press = { node, x: e.clientX, y: e.clientY, at: [e.clientX, e.clientY], touch };
  // With a finger, moving straight away scrolls; holding first picks the player up.
  if (touch) press.timer = setTimeout(() => press && pickUp(), 350);
});

function pickUp() {
  const { node, at } = press;
  press.ghost = node.cloneNode(true);
  press.ghost.classList.add("ghost");
  document.body.append(press.ghost);
  document.body.classList.add("dragging");
  node.classList.add("dragged");
  follow(...at);
  press.scroller = setInterval(scrollAtEdge, 16);
}

function dropTarget(x, y) {
  // Anywhere on the bench is the bench: a drop there never swaps with the player in that row.
  const under = document.elementFromPoint(x, y)?.closest("#board .card, #board [data-party], #bench");
  return under && under !== press.node ? under : null;
}

function follow(x, y) {
  press.at = [x, y];
  press.ghost.style.transform = `translate(${x + 10}px, ${y + 10}px)`;
  const target = dropTarget(x, y);
  if (target === press.target) return;
  press.target?.classList.remove("target");
  target?.classList.add("target");
  press.target = target;
}

function scrollAtEdge() {
  const [x, y] = press.at;
  const board = document.elementFromPoint(x, y)?.closest("#bench") || $("board");
  const scrolls = board.scrollHeight > board.clientHeight + 1 && getComputedStyle(document.body).height !== "auto";
  const box = scrolls ? board.getBoundingClientRect() : { left: 0, top: 0, right: innerWidth, bottom: innerHeight };
  const push = (at, low, high) => (at < low + 40 ? at - low - 40 : at > high - 40 ? at - high + 40 : 0) / 4;
  const [dx, dy] = [push(x, box.left, box.right), push(y, box.top, box.bottom)];
  if (!dx && !dy) return;
  board.scrollBy(dx, dy);
  if (innerWidth <= 860) scrollBy(0, dy);
  follow(x, y);
}

addEventListener("pointermove", (e) => {
  if (!press) return;
  const far = Math.hypot(e.clientX - press.x, e.clientY - press.y) > 6;
  if (far) press.moved = true;
  if (!press.ghost) {
    if (!far) return;
    if (press.touch) return endPress(); // scrolling
    pickUp();
  }
  follow(e.clientX, e.clientY);
});
addEventListener("touchmove", (e) => press?.ghost && e.preventDefault(), { passive: false });

function endPress() {
  const done = press;
  press = null;
  if (!done) return null;
  clearTimeout(done.timer);
  clearInterval(done.scroller);
  done.ghost?.remove();
  done.node.classList.remove("dragged");
  done.target?.classList.remove("target");
  document.body.classList.remove("dragging");
  return done;
}

addEventListener("pointerup", (e) => {
  const done = endPress();
  if (!done) return;
  if (!done.ghost) return select(done.node);
  if (done.touch && !done.moved) return menuAt(done.node, e.clientX, e.clientY);
  if (!done.target) return status("Drop onto a player, open seat or the bench.");
  const { id, party } = done.target.dataset;
  move({ id: done.node.dataset.id, party: done.node.dataset.party }, party, id || null);
});
addEventListener("pointercancel", endPress);
addEventListener("keydown", (e) => e.key === "Escape" && endPress());
both("click", (e) => {
  // Enter and Space on a focused card; the mouse is handled above.
  const node = e.target.closest(".card");
  if (e.detail === 0 && node) select(node);
});

// ---------------------------------------------------------------- buttons
function showTypes() {
  const types = [...document.querySelectorAll("#types input:checked")].map((box) => box.value);
  act("show_raids", { types });
}

$("undo").onclick = () => act("undo");
$("reset").onclick = () => act("reset");
$("hide-bench").onchange = draw;
$("incomplete").onchange = (e) => act("show_incomplete", { show: e.target.checked });
/** Done with this edit; the board is drawn again when the page is opened. */
async function finish(name) {
  const done = await run(name);
  if (done) state = null;
}

$("apply").onclick = () => finish("apply_edit");
$("propose").onclick = saveProposal;
$("discard").onclick = discard;
$("save-copy").onclick = () => download("file_proposal", "", true);
