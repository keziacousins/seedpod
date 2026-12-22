import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";

/**
 * Keeps the page where it is while `locked`, so that a key that is shown once is not lost by accident:
 * Back and Forward change nothing and set `asking`; the nav and the breadcrumb, which are beside the dimmed stage, do
 * nothing; and the browser asks before the tab is closed or loaded again. `home` is the address to stay on.
 */
export function useKeep(locked, home) {
  const [asking, setAsking] = useState(false);
  const address = useRef(home);
  useLayoutEffect(() => {
    address.current = home;
  }, [home]);

  useEffect(() => {
    if (!locked) return undefined;
    // In the capture phase, so that it comes before the router.
    const back = (event) => {
      event.stopImmediatePropagation();
      window.history.pushState(null, "", address.current);
      setAsking(true);
    };
    const unload = (event) => {
      event.preventDefault();
      event.returnValue = "";
    };
    const beside = [...document.querySelectorAll(".sp-nav, .sp-top")];
    for (const element of beside) element.inert = true;
    window.addEventListener("popstate", back, true);
    window.addEventListener("beforeunload", unload);
    return () => {
      for (const element of beside) element.inert = false;
      window.removeEventListener("popstate", back, true);
      window.removeEventListener("beforeunload", unload);
    };
  }, [locked]);

  return { asking, stay: () => setAsking(false) };
}
