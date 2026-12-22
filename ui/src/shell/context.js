import { createContext } from "preact";
import { useContext, useLayoutEffect } from "preact/hooks";

/** `{setPage, setNotice, overlayHost}`, from `Shell`. */
export const ShellContext = createContext(null);

/**
 * Says what is on screen. `crumbs` is `[{label, href}]`, the last one being where you are; `title` is for the browser's
 * tab, without "Seedpod", and is the last crumb unless given.
 */
export function usePage({ crumbs, title = crumbs[crumbs.length - 1].label }) {
  const { setPage } = useContext(ShellContext);
  const key = JSON.stringify([crumbs, title]);
  useLayoutEffect(() => {
    setPage(crumbs);
    document.title = `${title}, Seedpod`;
  }, [key]);
}

/** `notify("Destroying dev-stack.")` shows a short message at the foot of the stage, in place of the one before. */
export const useNotify = () => useContext(ShellContext).setNotice;
