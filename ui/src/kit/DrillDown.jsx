import { cloneElement } from "preact";
import { useEffect, useState } from "preact/hooks";

const NARROW = "(max-width: 900px)";

function useNarrow() {
  const [narrow, setNarrow] = useState(() => Boolean(window.matchMedia?.(NARROW).matches));
  useEffect(() => {
    const query = window.matchMedia?.(NARROW);
    const follow = () => setNarrow(query.matches);
    query?.addEventListener("change", follow);
    return () => query?.removeEventListener("change", follow);
  }, []);
  return narrow;
}

const COVER = ["none", "names", "marks"];

/**
 * The first list and up to two panels on top of it (L2, L3). The list stays mounted, so its sort and scroll survive.
 *
 * `list` may be a function of `cover` ("none", "names" or "marks": how much of the list can be seen). A panel may be a
 * function of `covered`; an element gets `covered` as a prop. Give each panel `key={item id}`.
 *
 * At 900 px and below a panel covers everything under it (L9), and what is covered is taken out of the Tab order.
 */
export function DrillDown({ list, panels = [] }) {
  const open = panels.filter(Boolean).slice(0, 2);
  const depth = open.length;
  const narrow = useNarrow();
  return (
    <>
      <div class="sp-level" inert={narrow && depth > 0}>
        {typeof list === "function" ? list(COVER[depth]) : list}
      </div>
      {open.map((panel, i) => {
        const covered = i < depth - 1;
        return (
          <div key={i} class={`sp-slot sp-slot-${i + 1}${covered ? " sp-slot-covered" : ""}`} inert={narrow && covered}>
            {typeof panel === "function" ? panel(covered) : cloneElement(panel, { covered })}
          </div>
        );
      })}
    </>
  );
}
