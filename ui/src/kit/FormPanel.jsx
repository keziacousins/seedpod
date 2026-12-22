import { useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button } from "./Button.jsx";
import { useLayer } from "./useLayer.js";

/** The shade over the page. A click on it must not take focus out of the form or dialog. */
export function Scrim({ onClick, over }) {
  return (
    <div
      class={over ? "sp-scrim sp-scrim-dialog" : "sp-scrim"}
      onMouseDown={(event) => event.preventDefault()}
      onClick={onClick}
    />
  );
}

/** The panel on the right that a form and a shown-once secret share (F1, F6). */
export function Sheet({ layerRef, title, wide, closeDisabled, onClose, onScrim, children }) {
  const titleId = useId();
  return (
    <>
      <Scrim onClick={onScrim} />
      <div ref={layerRef} class={wide ? "sp-form sp-form-wide" : "sp-form"} role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <div class="sp-form-head">
          <h2 id={titleId} class="sp-title sp-clip" title={title}>
            {title}
          </h2>
          <Button kind="quiet" icon="close" label="Close form" disabled={closeDisabled} onClick={onClose} />
        </div>
        {children}
      </div>
    </>
  );
}

const FIRST = "input:not(:disabled), select:not(:disabled), textarea:not(:disabled)";

/** What takes focus for a field with an error. A group of options is marked, not one of its inputs. */
function controlOf(el) {
  if (!el.matches("fieldset")) return el;
  return el.querySelector("input:checked:not(:disabled)") || el.querySelector("input:not(:disabled)");
}

/**
 * A form in a panel over a dimmed page (F1). Mount it to open it. It is placed against its nearest positioned
 * ancestor, so do not put it inside a scroll area.
 *
 * - `dirty`: the person has changed something. Escape and a click on the page then do not close it (K2).
 * - `busy`: it is being sent. The button shows `busyLabel` and nothing can close the form or send it again (F7).
 * - `submitDisabled`: there is nothing to send, and the form says why.
 * - `error`: the API's own text, shown above the buttons (F4). Errors of one field go to that field.
 */
export function FormPanel({ title, intro, submitLabel, busyLabel, submitDisabled, busy, error, dirty, wide, onSubmit, onClose, children }) {
  const form = useRef(null);
  const tried = useRef(false);
  const [, setTries] = useState(0);
  const ref = useLayer({
    onEscape: onClose,
    dirty: dirty || busy,
    trap: true,
    initialFocus: {
      get current() {
        return form.current.querySelector(FIRST);
      },
    },
  });

  useLayoutEffect(() => {
    const submit = form.current.querySelector("[data-sp-submit]");
    if (busy) {
      // A disabled button cannot keep focus.
      const at = document.activeElement;
      if (at === submit || !ref.current.contains(at)) ref.current.focus({ preventScroll: true });
      return;
    }
    if (!tried.current) return;
    const invalid = form.current.querySelector('[aria-invalid="true"]');
    if (!invalid && !error) return;
    tried.current = false;
    if (invalid) controlOf(invalid).focus();
    // Back from the wait to the button. With Enter in a field, focus is still there.
    else if (document.activeElement === ref.current) submit.focus();
  });

  const send = (event) => {
    event.preventDefault();
    if (busy || submitDisabled) return;
    tried.current = true;
    setTries((n) => n + 1);
    onSubmit();
  };

  return (
    <Sheet
      layerRef={ref}
      title={title}
      wide={wide}
      closeDisabled={busy}
      onClose={onClose}
      onScrim={dirty || busy ? undefined : onClose}
    >
      <form
        ref={form}
        class="sp-form-body"
        noValidate
        onSubmit={send}
        onInput={() => {
          tried.current = false;
        }}
      >
        <div class="sp-fields">
          {intro && <p class="sp-intro">{intro}</p>}
          {children}
        </div>
        <div class="sp-foot">
          {error && (
            <p class="sp-form-error sp-t-fail" role="alert">
              {error}
            </p>
          )}
          <div class="sp-acts">
            <Button disabled={busy} onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" kind="primary" data-sp-submit disabled={busy || submitDisabled}>
              {busy ? busyLabel || submitLabel : submitLabel}
            </Button>
          </div>
        </div>
      </form>
    </Sheet>
  );
}
