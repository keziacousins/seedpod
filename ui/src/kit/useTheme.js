import { useEffect, useState } from "preact/hooks";
import { useSaved } from "./useSaved.js";

const KEY = "seedpod_theme";
const THEMES = ["dark", "light"];
const lightQuery = () => window.matchMedia?.("(prefers-color-scheme: light)");

/** The saved choice, or the system's theme until there is one. Use it once, at the top of the app. */
export function useTheme() {
  const [system, setSystem] = useState(() => (lightQuery()?.matches ? "light" : "dark"));
  const [theme, setTheme] = useSaved(KEY, THEMES, system);

  useEffect(() => {
    const query = lightQuery();
    const follow = () => setSystem(query.matches ? "light" : "dark");
    query?.addEventListener("change", follow);
    return () => query?.removeEventListener("change", follow);
  }, []);

  return { theme, setTheme, toggleTheme: () => setTheme(theme === "dark" ? "light" : "dark") };
}
