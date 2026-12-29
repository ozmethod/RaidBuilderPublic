// Runs Python away from the page, so the page never freezes. Only used without the helper.
import { loadPyodide } from "./pyodide/pyodide.mjs";

let python;

/** Copy the data folder from (true) or to (false) the browser's own storage. */
const sync = (load) =>
  new Promise((resolve, reject) => python.FS.syncfs(load, (e) => (e ? reject(e) : resolve())));

/** Keep what the last request changed. A browser that refuses only forgets it later. */
const save = () => sync(false).catch((e) => console.warn("Could not save in this browser", e));

const ready = (async () => {
  let archive;
  [python, archive] = await Promise.all([
    loadPyodide({ indexURL: new URL("./pyodide/", import.meta.url).href, packages: ["tzdata"] }),
    fetch(new URL("./core.zip", import.meta.url)).then((r) => {
      if (!r.ok) throw new Error("core.zip is missing. Run tools/build_site.py.");
      return r.arrayBuffer();
    }),
  ]);
  python.unpackArchive(archive, "zip", { extractDir: "/raid" });
  python.FS.mkdirTree("/raid/data");
  try {
    python.FS.mount(python.FS.filesystems.IDBFS, {}, "/raid/data");
    await sync(true);
  } catch (e) {
    console.warn("Nothing can be kept in this browser", e); // for example a private window
  }
  python.runPython(`
import sys
sys.path[:0] = ["/raid/app", "/raid/bridge"]
import web_online
`);
  return python.globals.get("web_online");
})();

ready.then(
  () => postMessage({ ready: true }),
  (e) => postMessage({ failed: String(e.message || e) }),
);

const load = async (path) => (await fetch(new URL(path, import.meta.url))).arrayBuffer();
let extras; // what only the exports need, loaded the first time

/** The libraries for pictures and spreadsheets, and the font for the pictures. */
const loadExtras = () =>
  (extras ||= (async () => {
    const [sheets, plain, bold] = await Promise.all([
      load("./pyodide/xlsxwriter-3.3.7-py3-none-any.whl"),
      load("./fonts/DejaVuSans.ttf"),
      load("./fonts/DejaVuSans-Bold.ttf"),
      python.loadPackage("pillow"),
    ]);
    python.unpackArchive(sheets, "zip", { extractDir: "/raid/app" });
    python.FS.mkdirTree("/raid/fonts");
    python.FS.writeFile("/raid/fonts/DejaVuSans.ttf", new Uint8Array(plain));
    python.FS.writeFile("/raid/fonts/DejaVuSans-Bold.ttf", new Uint8Array(bold));
    python.runPython("import importlib, os; os.chdir('/raid/fonts'); importlib.invalidate_caches()");
  })().catch((e) => {
    extras = null; // try again next time
    throw e;
  }));

// These change nothing in the data folder.
const LOOKING = new Set(["act", "player_menu", "raid_menu", "edit", "overview", "progress"]);

onmessage = async ({ data: { id, name, args, file } }) => {
  try {
    const web = await ready;
    if (file) {
      if (/image|spreadsheet/.test(name)) await loadExtras();
      const made = web.file(name, JSON.stringify(args));
      const [title, kind, data] = made.toJs();
      made.destroy();
      postMessage({ id, answer: { name: title, blob: new Blob([data], { type: kind }) } });
      return;
    }
    const answer = JSON.parse(web.call(name, JSON.stringify(args)));
    if (!LOOKING.has(name) || answer.ok?.outcome) await save();
    postMessage({ id, answer });
  } catch (e) {
    postMessage({ id, crash: String(e.message || e) });
  }
};
