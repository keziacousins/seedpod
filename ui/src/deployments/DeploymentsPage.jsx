import { DrillDown } from "../kit/index.js";
import { usePage } from "../shell/context.js";
import { DeploymentList } from "./DeploymentList.jsx";
import { DeploymentPanel } from "./DeploymentPanel.jsx";
import { shortId } from "./model.js";
import { createLinks, deploymentUrl } from "./routes.js";
import { useDeployments } from "./useDeployments.js";

/** The breadcrumb and the title of a route. */
function describe({ deployment, list }, links) {
  const crumbs = [{ label: "Deployments", href: links.list() }];
  if (!deployment) return { crumbs, title: "Deployments" };
  const name = shortId(deployment.id);
  crumbs.push({ label: name, href: deploymentUrl(deployment.id, deployment.tab, list) });
  return { crumbs, title: deployment.tab === "history" ? `History, ${name}` : name };
}

/**
 * The deployments, and one panel over them. Like the Fleet page it stays mounted for every URL of the page, and the
 * panel is keyed by the id, so nothing is drawn or loaded again but what the URL changed (L8).
 */
export function DeploymentsPage({ route }) {
  const { list, deployment } = route;
  const links = createLinks(list);
  const data = useDeployments({ history: list.show === "all" });
  const row = deployment && data.rows.find(({ id }) => id === deployment.id);
  usePage(describe(route, links));
  return (
    <DrillDown
      list={(cover) => <DeploymentList data={data} route={route} links={links} cover={cover} />}
      panels={[
        deployment &&
          (() => (
            <DeploymentPanel key={deployment.id} id={deployment.id} tab={deployment.tab} row={row} links={links} reload={data.reload} />
          )),
      ]}
    />
  );
}
