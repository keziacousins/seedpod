import { ConfirmDialog } from "../kit/index.js";
import { apiClient } from "../lib/api-client.js";
import { useMounted } from "../lib/useMounted.js";
import { useSend } from "../lib/useSend.js";
import { useNotify } from "../shell/context.js";
import { RELOAD_TEXT, failureText, mayBeDone, reloadedText, toggleText, toggledText } from "./model.js";

/**
 * Sends one change. A failure is shown in the dialog; if that is gone by then, it is a notice. The list is read again
 * however it ends, since a failure may have been done, and the dialog does not wait for that.
 */
function useChange(path, words, said, { onClose, onDone }) {
  const notify = useNotify();
  const mounted = useMounted();
  const { busy, error, send } = useSend((answer) => {
    notify(said(answer));
    if (mounted.current) onClose();
  });
  const confirm = () =>
    send(async () => {
      try {
        return await apiClient.post(path);
      } catch (failure) {
        if (!mounted.current) notify(failureText(failure, words));
        throw mayBeDone(failure);
      } finally {
        onDone();
      }
    });
  // The server puts each thing wrong with the rules file on a line of its own.
  const lines = error && error.split("\n").flatMap((line, i) => (i ? [<br key={i} />, line] : [line]));
  return { busy, error: lines, onConfirm: confirm, onClose };
}

export function ToggleDialog({ rule, count, ...props }) {
  const verb = rule.enabled ? "disable" : "enable";
  const words = { failed: `Could not ${verb} the rule ${rule.name}`, maybe: `The rule ${rule.name} may have been ${verb}d.` };
  const done = toggledText(rule, count);
  const change = useChange(`/api/rules/${encodeURIComponent(rule.name)}/${verb}`, words, () => done, props);
  return (
    <ConfirmDialog
      title={`${rule.enabled ? "Disable" : "Enable"} ${rule.name}?`}
      text={toggleText(rule, count)}
      confirmLabel={`${rule.enabled ? "Disable" : "Enable"} rule`}
      busyLabel={rule.enabled ? "Disabling" : "Enabling"}
      {...change}
    />
  );
}

export function ReloadDialog(props) {
  const words = { failed: "Could not reload the rules", maybe: "The rules may have been reloaded." };
  const change = useChange("/api/rules/reload", words, (answer) => reloadedText(answer.summary), props);
  return (
    <ConfirmDialog title="Reload the rules?" text={RELOAD_TEXT} confirmLabel="Reload rules" busyLabel="Reloading" {...change} />
  );
}
