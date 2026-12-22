import { useEffect, useState } from "preact/hooks";

const KEY = "seedpod_theme";
const THEMES = ["dark", "light"];
const lightQuery = () => window.matchMedia?.("(prefers-color-scheme: light)");

// Storage can be blocked by the browser. The theme then lasts until the page is closed.
function savedTheme() {
  try {
    const saved = localStorage.getItem(KEY);
    return THEMES.includes(saved) ? saved : null;
  } catch {
    return null;
  }
}

/** The saved choice, or the system's theme until there is one. Use it once, at the top of the app. */
export function useTheme() {
  const [saved, setSaved] = useState(savedTheme);
  const [system, setSystem] = useState(() => (lightQuery()?.matches ? "light" : "dark"));

  useEffect(() => {
    const query = lightQuery();
    const follow = () => setSystem(query.matches ? "light" : "dark");
    query?.addEventListener("change", follow);
    return () => query?.removeEventListener("change", follow);
  }, []);

  const theme = saved || system;
  const setTheme = (next) => {
    setSaved(next);
    try {
      localStorage.setItem(KEY, next);
    } catch {
      // see savedTheme
    }
  };
  return { theme, setTheme, toggleTheme: () => setTheme(theme === "dark" ? "light" : "dark") };
}
