/** A thin promise layer over IndexedDB. */

export const DB_NAME = 'cowsnbulls';
export const DB_VERSION = 1;

/**
 * Schema steps, applied in order from the installed version. To change the
 * schema later, raise DB_VERSION and append a step; never edit an existing one.
 */
const MIGRATIONS = [
  (db) => {
    // selection, stats:*, state:*, settings
    db.createObjectStore('meta', { keyPath: 'key' });
    // target, guesses
    db.createObjectStore('library', { keyPath: 'name' });
    // The compound key makes the database itself reject a repeat within a cycle.
    const used = db.createObjectStore('usedWords', { keyPath: ['cycle', 'word'] });
    used.createIndex('byMode', 'mode');
    const games = db.createObjectStore('games', { keyPath: 'id' });
    games.createIndex('byModeAndStart', ['mode', 'startedAt']);
    games.createIndex('byStatus', 'status');
  },
];

let connection = null;
let onSuperseded = () => {};

/** Called when another copy of the app needs this one to let go of the database. */
export function setSupersededHandler(handler) {
  onSuperseded = handler;
}

function open() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = (event) => {
      for (let v = event.oldVersion; v < DB_VERSION; v += 1) MIGRATIONS[v](request.result, request.transaction);
    };
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      db.onclose = () => { connection = null; };
      db.onversionchange = () => {
        db.close();
        connection = null;
        onSuperseded();
      };
      resolve(db);
    };
  });
}

function connect() {
  connection ??= open().catch((error) => {
    connection = null;
    throw error;
  });
  return connection;
}

/** Turns an IDBRequest into a promise. */
export function req(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function beginTransaction(db, stores, mode) {
  // "strict" asks the browser to flush to disk before reporting success.
  return mode === 'readwrite'
    ? db.transaction(stores, mode, { durability: 'strict' })
    : db.transaction(stores, mode);
}

function dropConnection(db) {
  connection = null;
  db?.close();
}

async function attempt(stores, mode, work) {
  const db = await connect();
  try {
    const tx = beginTransaction(db, stores, mode);
    const committed = new Promise((resolve, reject) => {
      tx.oncomplete = resolve;
      tx.onabort = () => reject(tx.error ?? new DOMException('Transaction aborted', 'AbortError'));
    });
    committed.catch(() => {}); // Reported by the await below, or by the work error.
    let result;
    try {
      result = await work((name) => tx.objectStore(name));
    } catch (error) {
      try { tx.abort(); } catch { /* already finished */ }
      throw error;
    }
    await committed;
    return result;
  } catch (error) {
    dropConnection(db);
    throw error;
  }
}

const CONNECTION_ERRORS = new Set(['InvalidStateError', 'UnknownError', 'TransactionInactiveError']);

/**
 * Runs `work` in one transaction and resolves only after it has committed.
 * If `work` throws, everything it wrote is rolled back.
 *
 * iOS can drop the database connection while the app is in the background, so a
 * connection failure is retried once on a fresh connection. That is safe because
 * a failed transaction leaves nothing behind and every write in store.js first
 * re-reads the current state.
 */
export async function transact(stores, mode, work) {
  try {
    return await attempt(stores, mode, work);
  } catch (error) {
    if (!CONNECTION_ERRORS.has(error?.name)) throw error;
    return attempt(stores, mode, work);
  }
}
