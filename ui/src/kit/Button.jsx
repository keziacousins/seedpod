import { Icon } from "./Icon.jsx";
import { onPlainClick } from "./link.js";

/**
 * `kind`: plain, primary, danger (outlined in red), fill (filled red, only in a confirm dialog) or quiet. The text is
 * the children, or `label`. With an `icon` and no children it shows only the icon, and `label` names it (K1).
 * With `href` it is a link.
 */
export function Button({ kind = "plain", icon, label, href, onClick, class: extra, children, ...rest }) {
  const iconOnly = Boolean(icon) && !children;
  const classes = ["sp-btn", kind !== "plain" && `sp-btn-${kind}`, iconOnly && "sp-btn-icon", extra];
  const props = {
    ...(iconOnly && { "aria-label": label, title: label }),
    ...rest,
    class: classes.filter(Boolean).join(" "),
  };
  const content = (
    <>
      {icon && <Icon name={icon} />}
      {iconOnly ? null : children || label}
    </>
  );
  return href ? (
    <a href={href} onClick={onPlainClick(onClick)} {...props}>
      {content}
    </a>
  ) : (
    <button type="button" onClick={onClick} {...props}>
      {content}
    </button>
  );
}
