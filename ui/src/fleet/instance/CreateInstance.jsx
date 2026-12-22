import { FormPanel } from "../../kit/index.js";

/** A PLACEHOLDER. The create form replaces it. */
export function CreateInstance({ onClose }) {
  return (
    <FormPanel title="Create instance" submitLabel="Create instance" onSubmit={onClose} onClose={onClose}>
      <p>The form is not built yet.</p>
    </FormPanel>
  );
}
