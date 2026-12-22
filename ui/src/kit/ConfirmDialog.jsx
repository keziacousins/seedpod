import { useId, useLayoutEffect, useRef } from "preact/hooks";
import { Button } from "./Button.jsx";
import { TickField } from "./fields.jsx";
import { Scrim } from "./FormPanel.jsx";
import { Segments } from "./Segments.jsx";
import { useLayer } from "./useLayer.js";

/**
 * A decision with no more than one choice (F2). `title` names the thing and `text` says what happens (F3). Mount it to
 * open it.
 *
 * - `destructive`: the confirm button is filled red, and focus starts on Cancel (K3).
 * - `confirmDisabled`: it would do nothing, and `text` says why. Focus then starts on Cancel.
 * - `cancelLabel`: another word for "Cancel", where the thing to confirm is itself a cancel.
 * - `tick`: `{label, detail, checked, onChange}`.
 * - `choices`: `{label, options: [{value, label}], value, onChange, note}`. `label` names the group, and `note` says
 *   what the chosen one does.
 */
export function ConfirmDialog({ title, text, confirmLabel, busyLabel, cancelLabel = "Cancel", confirmDisabled, busy, error, destructive, tick, choices, onConfirm, onClose }) {
  const id = useId();
  const start = destructive || confirmDisabled ? "[data-sp-cancel]" : choices ? '.sp-seg-item[aria-pressed="true"]' : "[data-sp-confirm]";
  const ref = useLayer({ onEscape: onClose, dirty: busy, trap: true, initialFocus: start });
  const wasBusy = useRef(false);

  // The button that was pressed is disabled while busy, so focus waits on the dialog and then comes back.
  useLayoutEffect(() => {
    if (busy) ref.current.focus({ preventScroll: true });
    else if (wasBusy.current) ref.current.querySelector(start)?.focus();
    wasBusy.current = busy;
  }, [busy]);

  return (
    <>
      <Scrim over />
      <div
        ref={ref}
        class="sp-dialog"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        aria-describedby={`${id}-text`}
      >
        <h2 id={`${id}-title`} class="sp-title">
          {title}
        </h2>
        <p id={`${id}-text`} class="sp-intro">
          {text}
        </p>
        {choices && (
          <div class="sp-choices">
            <Segments
              label={choices.label}
              options={choices.options.map((o) => ({ id: o.value, label: o.label }))}
              value={choices.value}
              onChange={choices.onChange}
            />
            {choices.note && (
              <p class="sp-num" aria-live="polite">
                {choices.note}
              </p>
            )}
          </div>
        )}
        {tick && <TickField label={tick.label} hint={tick.detail} value={tick.checked} onChange={tick.onChange} />}
        {error && (
          <p class="sp-form-error sp-t-fail" role="alert">
            {error}
          </p>
        )}
        <div class="sp-acts">
          <Button data-sp-cancel disabled={busy} onClick={onClose}>
            {cancelLabel}
          </Button>
          <Button kind={destructive ? "fill" : "primary"} data-sp-confirm disabled={busy || confirmDisabled} onClick={onConfirm}>
            {busy ? busyLabel || confirmLabel : confirmLabel}
          </Button>
        </div>
      </div>
    </>
  );
}
