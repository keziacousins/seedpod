import { onPlainClick } from "./link.js";

/**
 * The sections of a panel. Each has its own URL (L8), so these are navigation links with `aria-current`, not ARIA tabs:
 * Tab moves between them and Enter opens one. A section without `href` is a button. `onChange` gets the id.
 */
export function Tabs({ label, tabs, value, onChange }) {
  return (
    <nav class="sp-tabs" aria-label={label}>
      {tabs.map(({ id, label: text, count, href }) => {
        const props = { key: id, class: "sp-tab", "aria-current": id === value ? "page" : undefined };
        const pick = onChange && (() => onChange(id));
        const content = (
          <>
            <span class="sp-bold-room" data-text={text}>
              {text}
            </span>
            {count != null && <span class="sp-tab-count sp-num"> {count}</span>}
          </>
        );
        return href ? (
          <a {...props} href={href} onClick={onPlainClick(pick)}>
            {content}
          </a>
        ) : (
          <button {...props} type="button" onClick={pick}>
            {content}
          </button>
        );
      })}
    </nav>
  );
}
