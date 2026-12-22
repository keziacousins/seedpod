import { useLayoutEffect, useRef } from "preact/hooks";

/** `.current` is false once the component is gone, for an answer that comes minutes later. */
export function useMounted() {
  const mounted = useRef(true);
  // Not `useEffect`: its clean-up runs only after the next paint, and an answer can come before that.
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  return mounted;
}
