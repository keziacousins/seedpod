import { useState } from "preact/hooks";
import { Button, useLayer } from "../../kit/index.js";

// How useLayer behaves in a real browser, without the looks of the real panel, form and dialog.
function Layer({ role, label, onClose, children, ...options }) {
  const ref = useLayer({ onEscape: onClose, ...options });
  return (
    <section ref={ref} role={role} aria-label={label} aria-modal={options.trap ? "true" : undefined}>
      <h2>{label}</h2>
      {children}
      <div class="sp-gallery-wrap">
        <Button onClick={onClose}>Close {label.toLowerCase()}</Button>
      </div>
    </section>
  );
}

export default function Layers() {
  const [open, setOpen] = useState([]);
  const [text, setText] = useState("");
  const show = (name) => () => setOpen([...open, name]);
  const close = (name) => () => setOpen(open.filter((other) => other !== name));
  return (
    <main class="sp-gallery">
      <h1 class="sp-title">Layers</h1>
      <div class="sp-gallery-wrap">
        <Button onClick={show("panel")}>Open panel</Button>
      </div>
      {open.includes("panel") && (
        <Layer role="region" label="Panel" onClose={close("panel")}>
          <div class="sp-gallery-wrap">
            <Button onClick={show("form")}>Open form</Button>
          </div>
        </Layer>
      )}
      {open.includes("form") && (
        <Layer role="dialog" label="Form" trap dirty={text !== ""} initialFocus="input" onClose={close("form")}>
          <label>
            Name <input class="sp-field" value={text} onInput={(event) => setText(event.currentTarget.value)} />
          </label>
          <div class="sp-gallery-wrap">
            <Button onClick={show("dialog")}>Open dialog</Button>
          </div>
        </Layer>
      )}
      {open.includes("dialog") && <Layer role="alertdialog" label="Dialog" trap onClose={close("dialog")} />}
    </main>
  );
}
