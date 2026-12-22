import { useEffect, useRef } from "preact/hooks";
import { useNotify } from "../shell/context.js";

const UNDER_WAY = ["provisioning", "destroying"];

/** Takes away a notice such as "Destroying dev-stack." once that is over, so that it does not contradict the state. */
export function useSettled(status) {
  const notify = useNotify();
  const before = useRef(status);
  useEffect(() => {
    if (UNDER_WAY.includes(before.current) && !UNDER_WAY.includes(status)) notify("");
    before.current = status;
  }, [status]);
}
