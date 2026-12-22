import { useEffect, useRef, useState } from "preact/hooks";
import { Banner, Button, TextField } from "../kit/index.js";
import { apiClient } from "../lib/api-client.js";
import { useSend } from "../lib/useSend.js";
import { checkKey } from "./check.js";
import "./login.css";

// The same drawing as the brand in the nav.
const LEAVES = [
  ["matrix(0.20268 -0.17007 0.17007 0.20268 0 20)", 75, 20],
  ["matrix(0.21673 0.15176 -0.15176 0.21673 -2.5 -18)", 80, 22],
  ["matrix(0.26358 0.02306 -0.02306 0.26358 -10 0)", 95, 25],
];

/** The login. It keeps the address, so that the page that was asked for shows after it. */
export function Login({ onLogin, theme }) {
  const [typed, setTyped] = useState("");
  const [edited, setEdited] = useState(false);
  const [ended, setEnded] = useState(false);
  const form = useRef(null);
  const { busy, error, send } = useSend(onLogin);
  const problem = edited ? "" : error;

  useEffect(() => {
    document.title = "Log in, Seedpod";
    // After the first draw, so that a screen reader hears it.
    setEnded(apiClient.wasRejected());
    form.current.querySelector("input").focus();
  }, []);

  useEffect(() => {
    if (!error) return;
    const field = form.current.querySelector("input");
    field.focus();
    field.select(); // a paste then replaces the key
  }, [error]);

  const submit = (event) => {
    event.preventDefault();
    setEdited(false);
    setEnded(false);
    send(() => checkKey(typed));
  };

  return (
    <main class={`sp sp-login ${theme}`}>
      {/* `post`, and a field with no name: the key can never get into the address. */}
      <form ref={form} method="post" noValidate onSubmit={submit}>
        <div class="sp-login-head">
          <svg width="56" height="56" viewBox="4 4 40 40" aria-hidden="true">
            <g transform="translate(24 24) scale(0.6)" fill="currentColor">
              {LEAVES.map(([transform, rx, ry]) => (
                <g key={rx} transform={transform}>
                  <ellipse rx={rx} ry={ry} />
                </g>
              ))}
            </g>
          </svg>
          <h1>Log in to Seedpod</h1>
        </div>
        <div role="alert">{ended && <Banner tone="warn" title="Your key no longer works. Log in again." />}</div>
        <TextField
          label="API key"
          type="password"
          mono
          // The key is this app's password: a password manager is a better place for it than a note or a file.
          autocomplete="current-password"
          readOnly={busy}
          value={typed}
          error={problem}
          onChange={(value) => {
            setTyped(value);
            setEdited(true);
          }}
        />
        <p class="sp-sr" role="alert">
          {problem}
        </p>
        <Button kind="primary" type="submit" disabled={busy}>
          {busy ? "Logging in" : "Log in"}
        </Button>
        <div class="sp-f">
          <p class="sp-hint">
            Setting up Seedpod? Make the first key on the Seedpod host with this command. After that, ask an
            administrator for a key.
          </p>
          <code class="sp-key sp-mono">seedpod-bootstrap create-admin &lt;username&gt;</code>
        </div>
      </form>
    </main>
  );
}
