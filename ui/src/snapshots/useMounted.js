import { useEffect, useRef } from "preact/hooks";

/** `.current` is false once the component is gone, for an answer that comes minutes later. */
export function useMounted() {
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  return mounted;
}
