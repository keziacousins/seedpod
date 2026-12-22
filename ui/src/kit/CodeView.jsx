import { useEffect, useRef, useState } from "preact/hooks";
import { Button } from "./Button.jsx";

/** A button that copies `text` and says what happened. */
export function CopyButton({ text, label = "Copy", ...rest }) {
  const [result, setResult] = useState("");
  const timer = useRef(null);
  useEffect(() => () => clearTimeout(timer.current), []);
  const copy = async () => {
    let next = "Copied";
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      next = "Could not copy"; // blocked, or a page without https
    }
    setResult(next);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setResult(""), 3000);
  };
  return (
    <>
      <Button {...rest} label={result || label} onClick={copy} />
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
