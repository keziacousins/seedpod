import { useId, useState } from "preact/hooks";
import { TextField } from "../kit/index.js";
import { formatAgo, sentence } from "../lib/format.js";
import { formatBytes } from "../lib/metrics.js";
import { useResource } from "../lib/useResource.js";
import { useMinute } from "../lib/useMinute.js";
import { imageNote } from "./model.js";

/** Why there is no list to choose from, or "". */
function tagProblem({ data, error }) {
  if (error) {
    // The server answers a registry that refuses or fails with a plain 500, which has no text of its own.
    const why = error.status === 500 ? "the registry refused or did not answer." : sentence(error.message);
    return `Tags could not be read: ${why} Type a tag.`;
  }
  if (data && !data.tags.length) return "The registry lists no tags for this. Type a tag.";
  return "";
}

/**
 * One tag, typed or chosen from the registry's list (the browser's own `datalist`). The list is read when the field
 * first gets focus, so that a form asks nothing that nobody wants.
 */
function TagField({ service, value, onChange, error }) {
  const id = useId();
  const [asked, setAsked] = useState(false);
  const tags = useResource(asked ? `/api/registry/tags/${encodeURIComponent(service.repository)}?limit=50` : null);
  const now = useMinute();
  const hint = [tags.loading && "Reading tags.", tagProblem(tags), value.trim() && imageNote(service.repository, value.trim())]
    .filter(Boolean)
    .join(" ");
  return (
    <>
      <TextField
        label={`Image tag of ${service.name}`}
        mono
        optional
        list={id}
        autocomplete="off"
        spellcheck={false}
        placeholder={service.external ? "From the profile" : "From the branch"}
        value={value}
        onChange={onChange}
        onFocus={() => setAsked(true)}
        hint={hint || undefined}
        error={error}
      />
      <datalist id={id}>
        {(tags.data?.tags || []).map((tag) => (
          <option key={tag.tag} value={tag.tag}>
            {[formatAgo(tag.pushed_at, now), tag.size_bytes ? formatBytes(tag.size_bytes) : ""].filter(Boolean).join(", ")}
          </option>
        ))}
      </datalist>
    </>
  );
}

export function TagFields({ services, value, onChange, errors = {} }) {
  return services.map((service) => (
    <TagField
      key={service.name}
      service={service}
      value={value[service.name] || ""}
      error={errors[service.name]}
      onChange={(tag) => onChange({ ...value, [service.name]: tag })}
    />
  ));
}
