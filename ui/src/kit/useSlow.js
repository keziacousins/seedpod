import { useEffect, useState } from "preact/hooks";

/** True once `waiting` has lasted 300 ms, which is when "Loading" is worth saying (E1). */
export function useSlow(waiting) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!waiting) return undefined;
    const timer = setTimeout(() => setSlow(true), 300);
    return () => {
      clearTimeout(timer);
      setSlow(false);
    };
  }, [waiting]);
  return waiting && slow;
}
