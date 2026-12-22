import { useEffect, useRef, useState } from "preact/hooks";
import { apiClient } from "../lib/api-client.js";
import { HIDE_AFTER_MS } from "./model.js";

/**
 * The value of one secret, asked for only by `show`. It lives in this state and nowhere else: it goes with the panel,
 * after `HIDE_AFTER_MS`, on `hide`, and when `version` changes. An answer that comes after one of these is dropped.
 */
export function useReveal(environment, name, version) {
  const [state, setState] = useState({ version: undefined, shown: null, busy: false, error: "" });
  const turn = useRef(0);
  const latest = useRef(version);
  latest.current = version;
  const now = state.version === version ? state : { shown: null, busy: false, error: "" };

  const hide = () => {
    turn.current += 1;
    setState({ version, shown: null, busy: false, error: "" });
  };
  // `after` is a read of the secret that is still under way. Its new `version` would hide a value that came before it.
  const show = async (after) => {
    if (now.busy) return;
    const mine = (turn.current += 1);
    setState({ version, shown: null, busy: true, error: "" });
    try {
      await after;
      if (turn.current !== mine) return;
      const answer = await apiClient.get(
        `/api/secrets/${encodeURIComponent(environment)}/${encodeURIComponent(name)}/reveal`,
      );
      if (turn.current === mine) setState({ version: latest.current, shown: answer.value, busy: false, error: "" });
    } catch (failure) {
      const error = failure.status === 404 ? "There is no secret with this name any more." : failure.message;
      if (turn.current === mine) setState({ version: latest.current, shown: null, busy: false, error });
    }
  };

  useEffect(() => {
    if (now.shown === null) return undefined;
    const timer = setTimeout(hide, HIDE_AFTER_MS);
    return () => clearTimeout(timer);
  }, [now.shown]);
  // Once a value is out of date it is not kept either.
  useEffect(() => {
    if (state.shown !== null && state.version !== version) hide();
  }, [version]);

  return { shown: now.shown, busy: now.busy, error: now.error, show, hide };
}
