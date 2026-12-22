import { useId } from "preact/hooks";

/**
 * The fields of a form. All are controlled: `onChange` gets the new value, not the event. `hint` and `error` are tied
 * to the control with aria-describedby (F4). An option is `{value, label, detail, aside, disabledReason}`; one with a
 * reason cannot be chosen, stays in the list and says why (F5).
 */
function useMessages(error, hint) {
  const id = useId();
  const errorId = error ? `${id}-error` : null;
  const hintId = hint ? `${id}-hint` : null;
  return {
    id,
    describedBy: [errorId, hintId].filter(Boolean).join(" ") || undefined,
    messages: (
      <>
        {error && (
          <p id={errorId} class="sp-hint sp-t-fail">
            {error}
          </p>
        )}
        {hint && (
          <p id={hintId} class="sp-hint">
            {hint}
          </p>
        )}
      </>
    ),
  };
}

const named = (label, optional) => (optional ? `${label} (optional)` : label);
const fieldClass = (mono) => (mono ? "sp-field sp-mono" : "sp-field");

function Line({ id, label, optional, children, messages }) {
  return (
    <div class="sp-f">
      <label class="sp-label" for={id}>
        {named(label, optional)}
      </label>
      {children}
      {messages}
    </div>
  );
}

function control({ id, describedBy }, error) {
  return { id, "aria-describedby": describedBy, "aria-invalid": error ? "true" : undefined };
}

export function TextField({ label, value, onChange, hint, error, mono, optional, type = "text", ...rest }) {
  const m = useMessages(error, hint);
  return (
    <Line id={m.id} label={label} optional={optional} messages={m.messages}>
      <input
        {...rest}
        {...control(m, error)}
        class={fieldClass(mono)}
        type={type}
        value={value}
        onInput={(event) => onChange(event.currentTarget.value)}
      />
    </Line>
  );
}

export function TextArea({ label, value, onChange, hint, error, mono, optional, rows = 3, ...rest }) {
  const m = useMessages(error, hint);
  return (
    <Line id={m.id} label={label} optional={optional} messages={m.messages}>
      <textarea
        {...rest}
        {...control(m, error)}
        class={fieldClass(mono)}
        rows={rows}
        value={value}
        onInput={(event) => onChange(event.currentTarget.value)}
      />
    </Line>
  );
}

/** A native select. An option can hold only text, so the reason of a disabled one is part of its name. */
export function SelectField({ label, value, onChange, options, hint, error, mono, optional, ...rest }) {
  const m = useMessages(error, hint);
  return (
    <Line id={m.id} label={label} optional={optional} messages={m.messages}>
      <select
        {...rest}
        {...control(m, error)}
        class={fieldClass(mono)}
        value={value}
        onChange={(event) => onChange(event.currentTarget.value)}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value} disabled={Boolean(option.disabledReason)}>
            {option.disabledReason ? `${option.label}: ${option.disabledReason}` : option.label}
          </option>
        ))}
      </select>
    </Line>
  );
}

function Options({ type, label, options, chosen, pick, hint, error, mono, optional, two }) {
  const m = useMessages(error, hint);
  const radio = type === "radio";
  return (
    <fieldset
      class="sp-f"
      role={radio ? "radiogroup" : undefined}
      aria-labelledby={`${m.id}-legend`}
      aria-describedby={m.describedBy}
      aria-invalid={radio && error ? "true" : undefined}
    >
      <legend id={`${m.id}-legend`} class="sp-label">
        {named(label, optional)}
      </legend>
      <div class={two ? "sp-opts sp-opts-two" : "sp-opts"}>
        {options.map((option, index) => {
          const id = `${m.id}-${index}`;
          const checked = chosen(option.value);
          const aside = option.disabledReason || option.aside;
          const off = Boolean(option.disabledReason);
          const classes = ["sp-opt", radio && checked && "sp-opt-on sp-selected", off && "sp-opt-off"];
          return (
            <label key={option.value} class={classes.filter(Boolean).join(" ")}>
              <input
                type={type}
                name={m.id}
                value={option.value}
                checked={checked}
                disabled={off}
                aria-labelledby={`${id}-label`}
                aria-describedby={[option.detail && `${id}-detail`, aside && `${id}-aside`].filter(Boolean).join(" ") || undefined}
                aria-invalid={!radio && error ? "true" : undefined}
                onChange={(event) => pick(option.value, event.currentTarget.checked)}
              />
              <span class="sp-opt-text">
                <span id={`${id}-label`} class={mono ? "sp-mono" : undefined}>
                  {option.label}
                </span>
                {option.detail && <small id={`${id}-detail`}>{option.detail}</small>}
              </span>
              {aside && (
                <span id={`${id}-aside`} class="sp-opt-aside sp-num">
                  {aside}
                </span>
              )}
            </label>
          );
        })}
      </div>
      {m.messages}
    </fieldset>
  );
}

/** One of a few. `two` puts the options in two columns where there is room. */
export function RadioField({ value, onChange, ...rest }) {
  return <Options {...rest} type="radio" chosen={(v) => v === value} pick={(v) => onChange(v)} />;
}

/** Any number of a few. `value` is the list of chosen values, in the order of the options. */
export function CheckField({ value, onChange, options, ...rest }) {
  const pick = (picked, on) =>
    onChange(options.map((o) => o.value).filter((v) => (v === picked ? on : value.includes(v))));
  return <Options {...rest} options={options} type="checkbox" chosen={(v) => value.includes(v)} pick={pick} />;
}

/** One tick box. `value` is true or false. */
export function TickField({ label, value, onChange, hint, error, ...rest }) {
  const m = useMessages(error, hint);
  return (
    <div class="sp-f">
      <label class="sp-tick">
        <input
          {...rest}
          {...control(m, error)}
          type="checkbox"
          checked={value}
          onChange={(event) => onChange(event.currentTarget.checked)}
        />
        {label}
      </label>
      {m.messages}
    </div>
  );
}
