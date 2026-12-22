import { useState } from "preact/hooks";

// Storage can be blocked by the browser. A choice then lasts until the page is closed.
function read(key, values) {
  try {
    const saved = localStorage.getItem(key);
    return values.includes(saved) ? saved : null;
  } catch {
    return null;
  }
}

/** A choice of one of `values`, remembered in the browser. Until there is one, it is `initial`: the first, unless given. */
export function useSaved(key, values, initial = values[0]) {
  const [saved, setSaved] = useState(() => read(key, values));
  const save = (next) => {
    setSaved(next);
    try {
      localStorage.setItem(key, next);
    } catch {
      // see read
    }
  };
  return [saved || initial, save];
}
