import { useEffect, useState } from "preact/hooks";
import { live } from "./useLive.js";

/** The script that a page loads. The build names it after its content, so another name is another version. */
export const scriptOf = (page) => page.querySelector('script[type="module"][src^="/assets/"]')?.getAttribute("src") ?? null;

/**
 * True once the server has another version of the UI than this page. It asks when the page opens (a browser can open an
 * old copy), when live updates return (an upgrade restarts the server), and when the page is looked at again.
 * A page that was not built, such as that of the dev server, never asks.
 */
export function useNewVersion() {
  const [isNew, setIsNew] = useState(false);
  useEffect(() => {
    const mine = scriptOf(document);
    if (!mine) return undefined;
    let ended = false;
    const ask = async () => {
      try {
        const answer = await fetch("/", { cache: "no-store" });
        if (!answer.ok) return;
        const theirs = scriptOf(new DOMParser().parseFromString(await answer.text(), "text/html"));
        if (!ended && theirs) setIsNew(theirs !== mine);
      } catch {
        // no answer: the next time asks again
      }
    };
    const look = () => document.visibilityState === "visible" && ask();
    ask();
    const forget = live.onReturn(ask);
    document.addEventListener("visibilitychange", look);
    return () => {
      ended = true;
      forget();
      document.removeEventListener("visibilitychange", look);
    };
  }, []);
  return isNew;
}
