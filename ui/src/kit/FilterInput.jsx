/** The text filter of a list or a log. Escape empties it first. Only the next Escape closes the panel (K2). */
export function FilterInput({ label, value, onChange, class: className = "" }) {
  return (
    <input
      class={`sp-field ${className}`}
      type="search"
      aria-label={label}
      placeholder={label}
      value={value}
      onInput={(event) => onChange(event.currentTarget.value)}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || !event.currentTarget.value) return;
        event.preventDefault();
        onChange("");
      }}
    />
  );
}
