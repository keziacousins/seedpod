/**
 * Copies `text` and says if it worked. `near` is the button that was clicked.
 *
 * A browser gives `navigator.clipboard` only to https and localhost, and Seedpod is often opened by plain http on a
 * private network. There the older command still copies, from a selected field. The field goes beside the button, so
 * that it is inside the dialog that holds the focus.
 */
export async function copyText(text, near) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return copySelected(text, near?.parentElement || document.body);
  }
}

function copySelected(text, host) {
  const before = document.activeElement;
  const box = document.createElement("textarea");
  box.value = text;
  box.readOnly = true;
  box.className = "sp-sr";
  box.setAttribute("aria-hidden", "true");
  host.append(box);
  try {
    box.select();
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    box.remove();
    before?.focus?.({ preventScroll: true });
  }
}
