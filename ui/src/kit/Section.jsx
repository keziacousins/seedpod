/** A titled part of an overview. `action` is a button, placed at the right of the title. */
export function Section({ title, action, children }) {
  return (
    <section class="sp-section">
      <div class="sp-section-head">
        <h3>{title}</h3>
        {action}
      </div>
      {children}
    </section>
  );
}
