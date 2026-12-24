const fs = require("fs");
const path = require("path");
const { createJsonFile } = require("./jsonFile");

// For the orders cache: one JSON file with every order of every store
// (~57 MB pretty-printed). jsonFile.js's write() stringifies and writes it in
// one go, and nothing else — no request at all — is answered meanwhile. One
// "anything new?" round over 7 stores wrote it 7 times in a row and froze the
// server for seconds, so Porudžbine opened slowly.
//
// Here a write is put together and saved piece by piece, letting requests
// through between the pieces, and several changes close together are written
// once. It goes to a temporary file that replaces the real one only when it's
// complete, so a process killed mid-write (every deploy does that) leaves the
// previous whole file instead of a cut-off one.
//
// Shape: { [id]: { ...fields, orders: [...] } }. Entries and their orders
// arrays must be replaced on change, never modified in place: the write works
// from the ones it saw at the start, so what it saves belongs together even
// if a store changes halfway through.

const DATA_DIR = path.join(__dirname, "..", "data");
const PIECE_SIZE = 250;
const RETRY_MS = 30 * 1000;
const STALE_TMP_MS = 10 * 60 * 1000;

const nextTurn = () => new Promise((resolve) => setImmediate(resolve));

function* pieces(snapshot) {
  let first = true;
  yield "{";
  for (const [id, { orders = [], ...fields }] of Object.entries(snapshot)) {
    const head = JSON.stringify(fields).slice(0, -1);
    yield `${first ? "" : ","}\n${JSON.stringify(id)}:${head}${head === "{" ? "" : ","}"orders":[`;
    first = false;
    for (let i = 0; i < orders.length; i += PIECE_SIZE) {
      const part = JSON.stringify(orders.slice(i, i + PIECE_SIZE)).slice(1, -1);
      yield `${i ? ",\n" : "\n"}${part}`;
    }
    yield "]}";
  }
  yield "\n}\n";
}

// getValue: returns the current value at the moment a write starts.
function createBackgroundJsonFile(filename, getValue) {
  const filePath = path.join(DATA_DIR, filename);
  const tmpPath = `${filePath}.${process.pid}.tmp`;
  let timer = null;
  let dueAt = 0;
  let writing = false;

  // Temporary files of processes killed mid-write.
  function removeStaleTmp() {
    try {
      for (const name of fs.readdirSync(DATA_DIR)) {
        if (!name.startsWith(`${filename}.`) || !name.endsWith(".tmp")) continue;
        const full = path.join(DATA_DIR, name);
        if (Date.now() - fs.statSync(full).mtimeMs > STALE_TMP_MS) fs.unlinkSync(full);
      }
    } catch {
      // No data folder yet, or another process got there first.
    }
  }

  async function write() {
    await fs.promises.mkdir(DATA_DIR, { recursive: true });
    const handle = await fs.promises.open(tmpPath, "w");
    try {
      for (const piece of pieces({ ...getValue() })) {
        // eslint-disable-next-line no-await-in-loop
        await handle.writeFile(piece);
        // eslint-disable-next-line no-await-in-loop
        await nextTurn();
      }
      await handle.sync();
    } finally {
      await handle.close();
    }
    await fs.promises.rename(tmpPath, filePath);
  }

  async function run() {
    timer = null;
    // A change that comes in during a write schedules its own, after it.
    if (writing) return schedule(1000);
    writing = true;
    try {
      await write();
    } catch (err) {
      console.error(`${new Date().toISOString()} [${filename}] upis nije uspeo:`, err?.message);
      schedule(RETRY_MS);
    } finally {
      writing = false;
    }
    return undefined;
  }

  // Write within delayMs. An already scheduled earlier write covers it.
  function schedule(delayMs) {
    const at = Date.now() + delayMs;
    if (timer && dueAt <= at) return;
    clearTimeout(timer);
    dueAt = at;
    timer = setTimeout(run, delayMs);
    // Never the reason a one-off script stays alive for minutes.
    if (delayMs > 5000) timer.unref();
  }

  removeStaleTmp();
  return { read: createJsonFile(filename, {}).read, schedule };
}

module.exports = { createBackgroundJsonFile };
