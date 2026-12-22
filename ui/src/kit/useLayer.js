import { useLayoutEffect, useRef, useState } from "preact/hooks";

/**
 * One stack for everything that opens over the page: panels, forms and dialogs (K2, K3).
 *
 *   const ref = useLayer({ onEscape: onClose, dirty, trap: true, initialFocus: "input" });
 *   return <form ref={ref} role="dialog" aria-modal="true" aria-label={title}>...</form>;
 *
 * - `onEscape` is called for the top layer only. While `dirty`, Escape does nothing, for the layers below too.
 * - `trap` keeps focus inside. A layer with a trap is above every layer without one. Otherwise the one that is later
 *   in the document is on top, as it is on the screen.
 * - `initialFocus` is a ref or a selector inside the layer. The default is the layer itself, so give it a label.
 * - On close, focus goes back to what opened it. If that is gone, to what opened the layer before, and so on.
 * - When the element with focus in a layer is removed, at once or later, the layer takes the focus.
 *
 * Mount the component to open the layer and unmount it to close it. A component inside a layer that uses Escape for
 * itself calls `preventDefault()` on the event.
 */
export function useLayer({ onEscape, dirty = false, trap = false, initialFocus } = {}) {
  const ref = useRef(null);
  // Read while rendering: the opener may be hidden or removed by the same render that opens the layer.
  const [layer] = useState(() => {
    const opener = focused();
    return { el: null, opener, parent: opener ? layerAround(opener) : closing || topLayer() };
  });
  Object.assign(layer, { onEscape, dirty, trap });

  // A button can go away after it got the focus back, for example when the answer to its own action is read.
  useLayoutEffect(() => {
    // Not while a layer is closing: what opened it gets the focus first.
    if (!closing && layer.held && !layer.held.isConnected && !focused() && topLayer() === layer) tryFocus(layer.el);
  });

  useLayoutEffect(() => {
    const el = ref.current;
    layer.el = el;
    el.dataset.spLayer = trap ? "modal" : "panel";
    if (!el.hasAttribute("tabindex")) el.tabIndex = -1;
    add(layer);
    if (topLayer() === layer && !el.contains(focused())) {
      const target = typeof initialFocus === "string" ? el.querySelector(initialFocus) : initialFocus?.current;
      if (!tryFocus(target)) tryFocus(el);
    }
    return () => {
      remove(layer);
      if (focused() && !el.contains(focused())) return; // the person has moved on
      // After this render, because the opener may come back in it, or another layer may open and take focus.
      closing = layer;
      queueMicrotask(() => {
        closing = null;
        giveBack(layer);
      });
    };
  }, []);

  return ref;
}

const TABBABLE = "a[href], button, input:not([type=hidden]), select, textarea, summary, [tabindex]";
const layers = new Set();
// The layer that closes in the current render. One that opens in the same render takes its place, for example the
// screen with a new key after the form that made it.
let closing = null;

function add(layer) {
  if (layers.size === 0) {
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("focusin", onFocusIn);
  }
  layers.add(layer);
}

function remove(layer) {
  layers.delete(layer);
  if (layers.size === 0) {
    document.removeEventListener("keydown", onKeyDown);
    document.removeEventListener("focusin", onFocusIn);
  }
}

function isAbove(a, b) {
  if (a.trap !== b.trap) return a.trap;
  return Boolean(b.el.compareDocumentPosition(a.el) & Node.DOCUMENT_POSITION_FOLLOWING);
}

function highest(candidates) {
  return candidates.reduce((top, layer) => (!top || isAbove(layer, top) ? layer : top), null);
}

const topLayer = () => highest([...layers]);
const layerAround = (node) => highest([...layers].filter((layer) => layer.el.contains(node)));

/** The element with focus, or null when nothing has it. */
function focused() {
  const el = document.activeElement;
  return el && el !== document.body ? el : null;
}

function tryFocus(el) {
  if (!el?.isConnected) return false;
  // Without preventScroll the browser may scroll the page to a panel that is still sliding in.
  el.focus({ preventScroll: true });
  return document.activeElement === el;
}

function giveBack(layer) {
  if (focused() && !layer.el.contains(focused())) return;
  const top = topLayer();
  const targets = [];
  for (let from = layer; from; from = from.parent) {
    if (from !== layer && layers.has(from)) {
      targets.push(from.el);
      break;
    }
    targets.push(from.opener);
  }
  targets.push(top?.el);
  if (targets.some((el) => el && (!top?.trap || top.el.contains(el)) && tryFocus(el))) return;

  const main = document.querySelector(".sp main");
  if (main && !main.hasAttribute("tabindex")) main.tabIndex = -1;
  tryFocus(main);
}

function tabbable(el) {
  const all = [...el.querySelectorAll(TABBABLE)].filter(
    (node) => node.tabIndex >= 0 && !node.disabled && (node.checkVisibility?.({ visibilityProperty: true }) ?? true),
  );
  // Tab reaches only the chosen radio button of a group.
  const chosen = new Set(all.filter((node) => node.type === "radio" && node.checked).map((node) => node.name));
  return all.filter((node) => node.type !== "radio" || node.checked || !chosen.has(node.name));
}

function onKeyDown(event) {
  const top = topLayer();
  if (event.defaultPrevented) return;
  if (event.key === "Escape" && !event.repeat && !event.isComposing && !top.dirty) top.onEscape?.();
  if (event.key === "Tab" && top.trap) keepInside(event, top.el);
}

function keepInside(event, el) {
  const nodes = tabbable(el);
  const first = nodes[0] || el;
  const last = nodes[nodes.length - 1] || el;
  const at = focused();
  const leaving = !at || !el.contains(at) || (event.shiftKey ? at === first || at === el : at === last);
  if (!leaving && nodes.length) return;
  event.preventDefault();
  (event.shiftKey ? last : first).focus();
}

function onFocusIn(event) {
  for (const layer of layers) if (layer.el.contains(event.target)) layer.held = event.target;
  const top = topLayer();
  if (top.trap && !top.el.contains(event.target)) tryFocus(tabbable(top.el)[0]) || tryFocus(top.el);
}
