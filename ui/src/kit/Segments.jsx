/** A choice of one from a few. `label` names the group for screen readers. `onChange` gets the option's id. */
export function Segments({ label, options, value, onChange }) {
  return (
    <div class="sp-seg" role="group" aria-label={label}>
      {options.map((option) => (
        <button
          key={option.id}
          type="button"
          class="sp-seg-item"
          aria-pressed={option.id === value ? "true" : "false"}
          onClick={() => onChange(option.id)}
        >
          {option.label}
          {option.count != null && <span class="sp-num"> {option.count}</span>}
        </button>
      ))}
    </div>
  );
}
