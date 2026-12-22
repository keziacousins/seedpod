import { sentence } from "./format.js";

/**
 * The failures of the lists, as one error for the table and the notes under it. `parts` is `[{label, resource}]`.
 * A key may be allowed to see one kind and not the other: that is a note, not a failure, while there is another part.
 */
export function listProblems(parts) {
  const denied = parts.filter(({ resource }) => resource.error?.status === 403 && !resource.data);
  const allDenied = denied.length === parts.length;
  const failed = parts.filter((part) => part.resource.error && (allDenied || !denied.includes(part)));
  const notes = allDenied ? [] : denied.map(({ label, resource }) => `The ${label} are not shown: ${sentence(resource.error.message)}`);
  if (!failed.length) return { error: null, notes };

  const texts = new Map(); // one sentence for parts that failed in the same way
  for (const { label, resource } of failed) {
    const message = sentence(resource.error.message);
    texts.set(message, [...(texts.get(message) || []), label]);
  }
  const ages = failed.map(({ resource }) => resource.asOf).filter(Boolean);
  return {
    error: {
      message: [...texts].map(([message, labels]) => `Could not load the ${labels.join(" and ")}: ${message}`).join(" "),
      asOf: ages.length ? Math.min(...ages) : undefined,
    },
    notes,
  };
}
