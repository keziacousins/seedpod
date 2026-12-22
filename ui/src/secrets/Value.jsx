import { useRef, useState } from "preact/hooks";
import { Button, Section } from "../kit/index.js";

/** A shown value, with its line breaks. A failed copy says so and selects the text. */
export function Value({ name, value }) {
  const box = useRef(null);
  const [copied, setCopied] = useState(null);
  const copy = async () => {
    setCopied(null);
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
    } catch {
      box.current.focus();
      box.current.select();
      setCopied(false);
    }
  };
  return (
    <Section title="Value" action={<Button onClick={copy}>Copy</Button>}>
      <textarea
        ref={box}
        class="sp-key sp-mono"
        aria-label={`Value of ${name}`}
        readOnly
        spellcheck={false}
        rows={Math.min(12, Math.max(1, value.split("\n").length, Math.ceil(value.length / 80)))}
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
