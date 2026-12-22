import { ConfirmDialog } from "../kit/index.js";
import { apiClient } from "../lib/api-client.js";
import { useMounted } from "../lib/useMounted.js";
import { useSend } from "../lib/useSend.js";
import { useNotify } from "../shell/context.js";
import { RELOAD_TEXT, mayBeDone, reloadedText, toggleText } from "./model.js";

/** Sends one change. The list is read again however it ends, since a failure may have been done. */
function useChange(path, said, { onClose, onDone }) {
  const notify = useNotify();
  const mounted = useMounted();
  const { busy, error, send } = useSend((answer) => {
    notify(said(answer));
    if (mounted.current) onClose();
  });
  const confirm = () =>
    send(() =>
      apiClient
        .post(path)
        .catch((failure) => {
          throw mayBeDone(failure);
        })
        .finally(onDone),
    );
  return { busy, error, onConfirm: confirm, onClose };
}

export function ToggleDialog({ rule, ...props }) {
  const verb = rule.enabled ? "disable" : "enable";
  const done = `${rule.enabled ? "Disabled" : "Enabled"} rule ${rule.name}.`;
  const change = useChange(`/api/rules/${encodeURIComponent(rule.name)}/${verb}`, () => done, props);
  return (
    <ConfirmDialog
      title={`${rule.enabled ? "Disable" : "Enable"} ${rule.name}?`}
      text={toggleText(rule)}
      confirmLabel={`${rule.enabled ? "Disable" : "Enable"} rule`}
      busyLabel={rule.enabled ? "Disabling" : "Enabling"}
      {...change}
    />
  );
}

export function ReloadDialog(props) {
  const change = useChange("/api/rules/reload", (answer) => reloadedText(answer.summary), props);
  return (
    <ConfirmDialog title="Reload the rules?" text={RELOAD_TEXT} confirmLabel="Reload rules" busyLabel="Reloading" {...change} />
  );
}
