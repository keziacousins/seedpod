import { Button } from "./Button.jsx";
import { Icon } from "./Icon.jsx";
import { onPlainClick } from "./link.js";
import { StateMark } from "./StateMark.jsx";
import { useSaved } from "./useSaved.js";

const LOGO = [
  "matrix(0.20268 -0.17007 0.17007 0.20268 0 20)",
  "matrix(0.21673 0.15176 -0.15176 0.21673 -2.5 -18)",
  "matrix(0.26358 0.02306 -0.02306 0.26358 -10 0)",
];
const SIZES = [
  [75, 20],
  [80, 22],
  [95, 25],
];

const LIVE = {
  on: { tone: "ok", text: "Live", title: "Live updates are on" },
  reconnecting: { tone: "warn", text: "Reconnecting", title: "Live updates stopped" },
  denied: {
    tone: "idle",
    text: "No live updates",
    title: "This key does not have events:stream, so pages do not change by themselves",
  },
};

/** A link with an `href`, else a button. The text stays in the page when the nav is collapsed, to name the item. */
function NavItem({ icon, label, title = label, href, onClick, current, class: extra = "" }) {
  const content = (
    <>
      <Icon name={icon} />
      <span class="sp-nav-text">{label}</span>
    </>
  );
  const props = { class: `sp-nav-item ${extra}`.trim(), title, "aria-current": current ? "page" : undefined };
  return href ? (
    <a {...props} href={href} onClick={onPlainClick(onClick)}>
      {content}
    </a>
  ) : (
    <button {...props} type="button" onClick={onClick}>
      {content}
    </button>
  );
}

function Crumbs({ crumbs }) {
  return (
    <nav class="sp-crumbs" aria-label="Breadcrumb">
      {crumbs.map(({ label, href, onClick }, i) => {
        if (i === crumbs.length - 1) {
          return (
            <h1 key={i} class="sp-crumb-here sp-clip" title={label} aria-current="page">
              {label}
            </h1>
          );
        }
        return (
          <span key={i} class="sp-crumb">
            {href ? (
              <a href={href} onClick={onPlainClick(onClick)}>
                {label}
              </a>
            ) : (
              <button type="button" class="sp-textbtn" onClick={onClick}>
                {label}
              </button>
            )}
            <span class="sp-crumb-sep" aria-hidden="true">
              /
            </span>
          </span>
        );
      })}
    </nav>
  );
}

/**
 * The nav, the top bar and the stage. `groups` is a list of groups of `{id, label, icon?, href?, onClick?}`; `current`
 * is the id of the section on screen; `crumbs` is `{label, href?, onClick?}`, the last one being where you are.
 * `live` is "on", "reconnecting" or "denied" (E5). Everything that belongs to the whole app is at the bottom of the nav (L7).
 * `onUpdate` is there when the server has a newer version of the UI, and loads it (E7).
 * Whether the nav is collapsed is remembered in the browser.
 *
 * `overlay` is where forms and dialogs go: over the stage, beside what is in it, and in no scroll area (F1).
 */
export function AppShell({ groups = [], current, crumbs = [], live = "on", onUpdate, theme, onTheme, onLogout, overlay, children }) {
  const [nav, setNav] = useSaved("seedpod_nav", ["open", "collapsed"]);
  const collapsed = nav === "collapsed";
  const updates = LIVE[live];
  return (
    <div class={collapsed ? "sp-app sp-app-collapsed" : "sp-app"}>
      <nav class="sp-nav" aria-label="Main">
        <div class="sp-brand">
          <svg width="32" height="32" viewBox="4 4 40 40" aria-hidden="true">
            <g transform="translate(24 24) scale(0.6)" fill="currentColor">
              {LOGO.map((transform, i) => (
                <g key={i} transform={transform}>
                  <ellipse rx={SIZES[i][0]} ry={SIZES[i][1]} />
                </g>
              ))}
            </g>
          </svg>
          <span class="sp-nav-text">Seedpod</span>
        </div>
        {groups.map((items, i) => (
          <div key={i} class="sp-nav-group">
            {items.map((item) => (
              <NavItem key={item.id} {...item} icon={item.icon || item.id} current={item.id === current} />
            ))}
          </div>
        ))}
        <div class="sp-nav-group sp-nav-end">
          {onUpdate && (
            <NavItem
              class="sp-nav-update"
              icon="reload"
              label="Load new version"
              title="Seedpod was upgraded, and this page is from before"
              onClick={onUpdate}
            />
          )}
          <div class="sp-nav-item sp-nav-live" role="status" title={updates.title}>
            <span class="sp-nav-markbox">
              <StateMark tone={updates.tone} />
            </span>
            <span class="sp-nav-text">{updates.text}</span>
          </div>
          <NavItem icon="theme" label={theme === "light" ? "Dark theme" : "Light theme"} onClick={onTheme} />
          <NavItem icon="logout" label="Log out" onClick={onLogout} />
          <Button
            kind="quiet"
            class="sp-nav-item sp-nav-toggle"
            title={collapsed ? "Expand navigation" : "Collapse navigation"}
            aria-label={collapsed ? "Expand navigation" : "Collapse navigation"}
            onClick={() => setNav(collapsed ? "open" : "collapsed")}
          >
            <Icon name={collapsed ? "expand" : "collapse"} />
            <span class="sp-nav-text">Collapse</span>
          </Button>
        </div>
      </nav>
      <div class="sp-main">
        <header class="sp-top">
          <Crumbs crumbs={crumbs} />
        </header>
        <main class="sp-stage">
          {children}
          {overlay}
        </main>
      </div>
    </div>
  );
}
