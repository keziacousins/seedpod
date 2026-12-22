import { CopyButton } from "./CodeView.jsx";
import { onPlainClick } from "./link.js";

/**
 * A grid of label and value. An item is `{label, value, href?, onClick?, mono?, tone?, action?, copy?}`. A web address
 * (`http...`) opens in a new tab. `action` is `{label, onClick}`, such as "Show". `copy` adds a Copy button for the
 * value, or for the text given as `copy`.
 */
export function Facts({ items }) {
  return (
    <dl class="sp-facts">
      {items.map(({ label, value, href, onClick, mono, tone, action, copy }) => {
        const missing = value === null || value === undefined || value === "";
        const outside = /^https?:/.test(href || "");
        return (
          <div key={label}>
            <dt>{label}</dt>
            <dd class={[mono && "sp-mono", tone && `sp-t-${tone}`].filter(Boolean).join(" ") || undefined}>
              {missing ? (
                "–"
              ) : href ? (
                <a href={href} onClick={onPlainClick(onClick)} {...(outside && { target: "_blank", rel: "noopener" })}>
                  {value}
                </a>
              ) : (
                value
              )}
              {action && (
                <button type="button" class="sp-textbtn" onClick={action.onClick}>
                  {action.label}
                </button>
              )}
              {copy && !missing && (
                <CopyButton class="sp-facts-copy" kind="quiet" text={copy === true ? String(value) : copy} />
              )}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}
