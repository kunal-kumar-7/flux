// Lets the AI assistant tell the rest of the app that it changed data, so
// lists and dashboards refresh immediately instead of on the next reload.

const EVENT = "app:data-changed";

export function notifyDataChanged(table?: string) {
  window.dispatchEvent(new CustomEvent(EVENT, { detail: { table } }));
}

/** Calls `cb` whenever one of `tables` changes (any table if `tables` is null). Returns an unsubscribe function. */
export function onDataChanged(tables: string[] | null, cb: () => void) {
  const handler = (e: Event) => {
    const table = (e as CustomEvent<{ table?: string }>).detail?.table;
    if (!tables || !table || tables.includes(table)) cb();
  };
  window.addEventListener(EVENT, handler);
  return () => window.removeEventListener(EVENT, handler);
}
