import { route as go } from "preact-router";
import { useState } from "preact/hooks";
import { ConfirmDialog, DrillDown, ShownOnce } from "../kit/index.js";
import { useLeaveGuard, whenBack } from "../lib/leave-guard.js";
import { useResource } from "../lib/useResource.js";
import { usePage } from "../shell/context.js";
import { Overlay } from "../shell/Shell.jsx";
import { CreateKey } from "./CreateKey.jsx";
import { KeyList } from "./KeyList.jsx";
import { KeyPanel } from "./KeyPanel.jsx";
import { keyName } from "./model.js";
import { createLinks } from "./routes.js";

/**
 * The keys, one panel over them, and the form for a new one. It stays mounted for every URL of the page, so the new key
 * is kept here, in memory only, until the person says that they have it.
 */
export function KeysPage({ route }) {
  const { list, key, creating } = route;
  const links = createLinks(list);
  const keys = useResource("/api/keys");
  const records = keys.data?.keys;
  const row = key && records?.find(({ id }) => String(id) === key.id);
  const [made, setMade] = useState(null); // the answer to the create, with the key in it
  const [sending, setSending] = useState(false);
  const keep = useLeaveGuard(sending || Boolean(made));

  const crumbs = [{ label: "API keys", href: links.list() }];
  if (key) crumbs.push({ label: row ? keyName(row) : `Key ${key.id}`, href: links.key(key.id) });
  usePage({ crumbs: key ? crumbs : [{ label: "API keys" }] });

  const created = (answer) => {
    keep.stay(); // a Back while it was sent asks nothing now
    setMade(answer);
    setSending(false);
    whenBack(() => go(links.list(), true)); // not over the entry of a blocked Back
    keys.reload();
  };
  const forget = () => {
    keep.stay();
    setMade(null);
  };

  return (
    <>
      <DrillDown
        list={(cover) => <KeyList keys={keys} route={route} links={links} cover={cover} />}
        panels={[
          key && (() => <KeyPanel key={key.id} id={key.id} row={row} keys={keys} links={links} />),
        ]}
      />
      {creating && !made && (
        <CreateKey
          keys={records}
          onBusy={setSending}
          onClose={() => go(links.list())}
          onUnsure={keys.reload}
          onDone={created}
        />
      )}
      {made && (
        <Overlay>
          <ShownOnce
            title="Copy your new key"
            intro="This is the only time Seedpod shows it. If you lose it, revoke the key and create another."
            label="API key"
            value={made.api_key}
            doneLabel="I have copied it"
            onDone={forget}
            onClose={keep.ask}
          />
        </Overlay>
      )}
      {made && keep.asking && (
        <Overlay>
          <ConfirmDialog
            title="Leave without the key?"
            text="Seedpod cannot show it again. If you have not copied it, you must revoke it and create another."
            cancelLabel="Stay"
            confirmLabel="Leave"
            destructive
            onConfirm={forget}
            onClose={keep.stay}
          />
        </Overlay>
      )}
    </>
  );
}
