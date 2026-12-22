import { StateMark } from "./StateMark.jsx";

/** A failure or another state at the top of an overview: what, why, and a button to where it is explained (S6). */
export function Banner({ tone = "fail", title, text, action }) {
  return (
    <div class={`sp-banner sp-t-${tone}`}>
      <StateMark tone={tone} />
      <div class="sp-banner-text">
        <b>{title}</b>
        {text && <span>{text}</span>}
      </div>
      {action && <div class="sp-banner-action">{action}</div>}
    </div>
  );
}
