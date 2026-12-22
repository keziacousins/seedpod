export function Tag({ mono, children }) {
  return <span class={mono ? "sp-tag sp-mono" : "sp-tag"}>{children}</span>;
}
