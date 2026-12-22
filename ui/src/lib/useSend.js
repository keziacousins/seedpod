import { useRef, useState } from "preact/hooks";

/**
 * Sends one change, however often the button is pressed. `send(request)` calls the request and then `done` with its
 * answer. A failure is kept as `error`, in the API's own words, so that the form or dialog stays open with it (F4).
 */
export function useSend(done) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const sending = useRef(false);
  const send = async (request) => {
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    setError("");
    try {
      done(await request());
    } catch (failure) {
      setError(failure.message);
      setBusy(false);
      sending.current = false;
    }
  };
  return { busy, error, send };
}
