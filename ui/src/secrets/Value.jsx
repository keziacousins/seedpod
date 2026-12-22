import { useRef, useState } from "preact/hooks";
import { Button, Section } from "../kit/index.js";
import { copyText } from "../lib/clipboard.js";

/** A shown value, with its line breaks. A failed copy says so and selects the text. */
export function Value({ name, value }) {
  const box = useRef(null);
  const [copied, setCopied] = useState(null);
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
    <Section title="Value" action={<Button kind="quiet" icon={copied ? "done" : "copy"} label="Copy" onClick={copy} />}>
      <textarea
        ref={box}
        class="sp-key sp-mono"
        aria-label={`Value of ${name}`}
        readOnly
        spellcheck={false}
        rows={Math.max(1, value.split("\n").length, Math.ceil(value.length / 80))}
        value={value}
      />
      <p role="status" class={copied === false ? "sp-t-fail" : "sp-hint"}>
        {copied === true && "Copied."}
        {copied === false && "Could not copy. The value is selected: copy it yourself."}
      </p>
      <p class="sp-hint">It is hidden again after a minute.</p>
    </Section>
  );
}
