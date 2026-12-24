/**
 * Amounts side by side, one row each: a label, a bar, the amount as text, and perhaps a second figure. An item is
 * `{id, label, share, text, aside?, href?, current?}`; `share` is the length of the bar, from 0 to 1. A row with an
 * `href` is a link. Bars are grey: colour means state (S1).
 */
export function Bars({ label, items }) {
  const aside = items.some((item) => item.aside !== undefined);
  return (
    <ul class={aside ? "sp-bars sp-bars-aside" : "sp-bars"} aria-label={label}>
      {items.map((item) => {
        const content = (
          <>
            <span class="sp-clip" title={item.label}>
              {item.label}
            </span>
            <span class="sp-bar-track" aria-hidden="true">
              <span class="sp-bar-fill" style={{ width: `${item.share * 100}%` }} />
            </span>
            <span class="sp-bar-figure sp-num">{item.text}</span>
            {aside && <span class="sp-bar-figure sp-num">{item.aside}</span>}
          </>
        );
        return (
          <li key={item.id}>
            {item.href ? (
              <a class={item.current ? "sp-bar sp-selected" : "sp-bar"} href={item.href} aria-current={item.current ? "true" : undefined}>
                {content}
              </a>
            ) : (
              <div class="sp-bar">{content}</div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
