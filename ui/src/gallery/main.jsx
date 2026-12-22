/**
 * The shared components with made-up data, for looking and for the browser tests. Only the dev server has it:
 * `npm run dev`, then /gallery.html?screen=Foundations&theme=light.
 *
 * A screen is the default export of `screens/<Name>.jsx`. It gets `theme` and `onTheme`, which changes the theme and
 * takes no arguments.
 */
import { render } from "preact";
import { useEffect, useState } from "preact/hooks";
import "../kit/styles/index.css";
import "./gallery.css";
import { useTheme } from "../kit/useTheme.js";

const screens = Object.fromEntries(
  Object.entries(import.meta.glob("./screens/*.jsx")).map(([path, load]) => [path.match(/([^/]+)\.jsx$/)[1], load]),
);
const params = new URLSearchParams(location.search);
const name = params.get("screen");

function ScreenList({ theme }) {
  return (
    <main class="sp-gallery">
      <h1 class="sp-title">{name ? `There is no screen called ${name}` : "Screens"}</h1>
      <ul class="sp-gallery-list">
        {Object.keys(screens).map((screen) => (
          <li key={screen}>
            <a href={`?screen=${screen}&theme=${theme}`}>{screen}</a>
          </li>
        ))}
      </ul>
    </main>
  );
}

function Gallery({ Screen }) {
  const own = useTheme();
  const [asked, setAsked] = useState(["dark", "light"].includes(params.get("theme")) ? params.get("theme") : null);
  const theme = asked || own.theme;
  const onTheme = asked ? () => setAsked(theme === "dark" ? "light" : "dark") : own.toggleTheme;
  useEffect(() => {
    document.title = `${name || "Screens"}, Seedpod gallery`;
  }, []);
  return (
    <div class={`sp ${theme}`} data-screen={name || ""}>
      <Screen theme={theme} onTheme={onTheme} />
    </div>
  );
}

const load = Object.hasOwn(screens, name) ? screens[name] : null;
const Screen = load ? (await load()).default : ScreenList;
render(<Gallery Screen={Screen} />, document.getElementById("app"));
