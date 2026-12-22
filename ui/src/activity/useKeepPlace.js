import { useLayoutEffect, useRef } from "preact/hooks";

/**
 * New rows come in above the ones on screen. While the person has scrolled down, or has the focus on a row, that row
 * stays where it is. At the top with no focus in the list, the newest rows show. `view` is the filter and the sort:
 * when the person changes them, the rows may move.
 */
export function useKeepPlace(view) {
  const last = useRef(view);
  const scroller = document.querySelector(".sp-table-scroll"); // the page has one table
  let held = null;

  // Read while rendering: the old rows are still on screen.
  if (scroller && last.current === view) {
    const focused = scroller.contains(document.activeElement) ? document.activeElement.closest("tbody tr") : null;
    let row = focused;
    if (!row && scroller.scrollTop > 0) {
      const top = scroller.querySelector("th").getBoundingClientRect().bottom;
      row = [...scroller.querySelectorAll("tbody tr")].find((item) => item.getBoundingClientRect().bottom > top);
    }
    if (row) held = { row, top: row.getBoundingClientRect().top };
  }

  useLayoutEffect(() => {
    last.current = view;
    if (held?.row.isConnected) scroller.scrollTop += held.row.getBoundingClientRect().top - held.top;
  });
}
