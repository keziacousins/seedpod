import { useEffect, useRef, useState } from "preact/hooks";
import { copyText } from "../lib/clipboard.js";
import { Button } from "./Button.jsx";

/** An icon that copies `text` (C7). It becomes a tick when that worked, and says so in words when it did not. */
export function CopyButton({ text, label = "Copy", ...rest }) {
  const [result, setResult] = useState("");
  const timer = useRef(null);
  useEffect(() => () => clearTimeout(timer.current), []);
  const copy = async (event) => {
    setResult((await copyText(text, event.currentTarget)) ? "Copied" : "Could not copy");
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setResult(""), 3000);
  };
  return (
    <>
      <Button {...rest} icon={result === "Copied" ? "done" : "copy"} label={result || label} onClick={copy}>
        {result === "Could not copy" && result}
      </Button>
      <span class="sp-sr" role="status">
        {result}
      </span>
    </>
  );
}

/** Read-only text, such as YAML. It fills the body of a `flush` panel and scrolls itself. */
export function CodeView({ text, label = "Text" }) {
  return (
    <div class="sp-code">
      <div class="sp-viewbar sp-code-bar">
        <CopyButton text={text} />
      </div>
      <pre class="sp-code-text sp-mono" tabIndex={0} role="group" aria-label={label}>
        {text}
      </pre>
    </div>
  );
}
