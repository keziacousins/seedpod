import { Button } from "./Button.jsx";
import { StateMark } from "./StateMark.jsx";
import { Tabs } from "./Tabs.jsx";
import { useLayer } from "./useLayer.js";

/**
 * One column of the drill-down: header, tabs and a body that is its one scroll area (L1). Use `flush` for a body that
 * scrolls itself (table, log, code): the child then fills the body.
 *
 * `covered` leaves only the title and the current tab. A flush child shows its own first column; anything else is
 * hidden. Escape closes the rightmost panel, and focus goes back to what opened it (K2, K3).
 */
export function Panel({ tone, title, state, actions, tabs, tab, onTab, onClose, covered = false, flush = false, children }) {
  const ref = useLayer({ onEscape: onClose });
  return (
    <section ref={ref} class={covered ? "sp-panel sp-panel-covered" : "sp-panel"} aria-label={title}>
      <div class="sp-head">
        <div class="sp-head-name">
          <StateMark tone={tone} />
          <h2 class="sp-title sp-clip" title={title}>
            {title}
          </h2>
          {state && <span class={`sp-head-state sp-t-${tone || "none"}`}>{state}</span>}
        </div>
        <div class="sp-head-actions">
          {actions}
          {onClose && <Button kind="quiet" icon="close" label="Close panel" onClick={onClose} />}
        </div>
      </div>
      {tabs && <Tabs label={`${title} sections`} tabs={tabs} value={tab} onChange={onTab} />}
      <div class="sp-body">
        {flush ? (
          children
        ) : (
          // Focusable, so that the keyboard can scroll a body that has nothing to click in it.
          <div class="sp-scroll" tabIndex={0} role="group" aria-label={`${title} details`}>
            {children}
          </div>
        )}
      </div>
    </section>
  );
}
