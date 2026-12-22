import { useId, useRef, useState } from "preact/hooks";
import { copyText } from "../lib/clipboard.js";
import { Button } from "./Button.jsx";
import { Sheet } from "./FormPanel.jsx";
import { useLayer } from "./useLayer.js";

/**
 * A secret that Seedpod shows once (F6). `intro` says that it is shown once. Only `onDone` closes it: Escape and a
 * click on the page do not, because the value would be lost. `onClose` is for the close button, where it must ask first.
 */
export function ShownOnce({ title, intro = "This is the only time Seedpod shows it.", label, value, doneLabel = "Done", onDone, onClose = onDone }) {
  const id = useId();
  const box = useRef(null);
  const [copied, setCopied] = useState(null);
  const ref = useLayer({ dirty: true, trap: true, initialFocus: "[data-sp-copy]" });

  const copy = async (event) => {
    setCopied(null);
    const done = await copyText(value, event.currentTarget);
    if (!done) {
      box.current.focus();
      box.current.select();
    }
    setCopied(done);
  };

  return (
    <Sheet layerRef={ref} title={title} onClose={onClose}>
      <div class="sp-fields">
        <p class="sp-intro">{intro}</p>
        <div class="sp-f">
          <label class="sp-label" for={id}>
            {label}
          </label>
          <textarea
            ref={box}
            id={id}
            class="sp-key sp-mono"
            readOnly
            rows={Math.max(1, value.split("\n").length, Math.ceil(value.length / 50))}
            value={value}
            onClick={(event) => event.currentTarget.select()}
          />
          <div class="sp-copy">
            <Button data-sp-copy icon="copy" onClick={copy}>
              Copy
            </Button>
            <p role="status" class={copied === false ? "sp-hint sp-t-fail" : "sp-hint"}>
              {copied === true && "Copied."}
              {copied === false && "Could not copy. The text is selected: copy it yourself."}
            </p>
          </div>
        </div>
      </div>
      <div class="sp-foot">
        <div class="sp-acts">
          <Button kind="primary" onClick={onDone}>
            {doneLabel}
          </Button>
        </div>
      </div>
    </Sheet>
  );
}
