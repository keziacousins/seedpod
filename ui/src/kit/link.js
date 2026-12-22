/**
 * The click handler of a link that also has a callback. A plain left click calls `handler`. A click with a modifier
 * key, or with another button, stays with the browser, so "open in a new tab" works.
 *
 * It stops the event because preact-router listens on the window and would go to the same address a second time.
 * Without a handler the link is left alone, and the router follows it.
 */
export function onPlainClick(handler) {
  if (!handler) return undefined;
  return (event) => {
    if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    event.stopPropagation();
    handler(event);
  };
}
