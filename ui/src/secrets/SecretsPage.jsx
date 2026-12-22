import { route as go } from "preact-router";
import { useState } from "preact/hooks";
import { DrillDown } from "../kit/index.js";
import { useResource } from "../lib/useResource.js";
import { useNotify, usePage } from "../shell/context.js";
import { chooseEnvironment, environmentGroups } from "./model.js";
import { createLinks, secretUrl } from "./routes.js";
import { AddSecret } from "./SecretForms.jsx";
import { SecretList } from "./SecretList.jsx";
import { SecretPanel } from "./SecretPanel.jsx";

/** The secrets of one environment at a time, and one panel over them. It stays mounted for every URL of the page. */
export function SecretsPage({ route }) {
  const { list, secret } = route;
  const links = createLinks(list);
  const environments = useResource("/api/environments");
  const known = environments.data?.environments;
  const chosen = chooseEnvironment({ show: list.show, open: secret?.environment, environments: known });
  // Without the list of environments the server chooses one: that of the key, or "local".
  const url = chosen
    ? `/api/secrets?environment=${encodeURIComponent(chosen)}`
    : environments.error || known
      ? "/api/secrets"
      : null;
  const resource = useResource(url);
  const environment = chosen || resource.data?.secrets[0]?.environment || null;
  const [adding, setAdding] = useState(false);
  const notify = useNotify();

  const crumbs = [{ label: "Secrets", href: links.list() }];
  if (secret) crumbs.push({ label: secret.key, href: secretUrl(secret.environment, secret.key, list) });
  usePage({ crumbs: secret ? crumbs : [{ label: "Secrets" }] });

  // Closing a panel goes back to the environment the list shows.
  const back = createLinks({ ...list, show: list.show || (secret ? environment : "") }).list();
  const added = (name, where) => {
    setAdding(false);
    if (where === environment) resource.reload();
    go(createLinks({ ...list, show: where }).secret(where, name));
    notify(`Added ${name} to ${where}.`);
  };

  return (
    <>
      <DrillDown
        list={(cover) => (
          <SecretList
            resource={resource}
            loading={url === null || resource.loading}
            environment={environment}
            groups={environmentGroups(known, environment)}
            environmentsError={environments.error}
            onRetryEnvironments={environments.reload}
            route={route}
            links={links}
            cover={cover}
            onAdd={() => setAdding(true)}
          />
        )}
        panels={[
          secret &&
            (() => (
              <SecretPanel
                key={`${secret.environment}/${secret.key}`}
                environment={secret.environment}
                name={secret.key}
                back={back}
                reload={resource.reload}
              />
            )),
        ]}
      />
      {adding && (
        <AddSecret
          environment={environment}
          environments={known}
          onClose={() => setAdding(false)}
          onUnsure={(where) => where === environment && resource.reload()}
          onDone={added}
        />
      )}
    </>
  );
}
