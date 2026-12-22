import { Button } from "./Button.jsx";

/**
 * A short message at the foot of the stage, such as "Destroying dev-stack." Keep it mounted and change `text`, so that
 * a screen reader hears it.
 */
export function Notice({ text, onDismiss }) {
  const dismiss = (event) => {
    // The button goes with the message: keep focus in the page.
    const main = event.currentTarget.closest("main");
    if (main) {
      main.tabIndex = -1;
      main.focus({ preventScroll: true });
    }
    onDismiss();
  };
  return (
    <div role="status">
      {text && (
        <div class="sp-note">
          <span>{text}</span>
          <Button kind="quiet" onClick={dismiss}>
            Dismiss
          </Button>
        </div>
      )}
    </div>
  );
}
