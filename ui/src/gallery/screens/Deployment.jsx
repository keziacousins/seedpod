import { useState } from "preact/hooks";
import { Banner, Button, DataTable, DrillDown, Facts, Notice, Panel, Section } from "../../kit/index.js";
import { Shell } from "../demo.jsx";
import { deployments, lists } from "../sample.js";

const FAILED = deployments.find((row) => row.status === "failed");

export default function Deployment({ theme, onTheme }) {
  const [item, setItem] = useState(FAILED.deployment_id);
  const [tab, setTab] = useState("overview");
  const [note, setNote] = useState("");
  const row = item && lists.deployments.rows.find((entry) => entry.id === item);
  const data = row && deployments.find((entry) => entry.deployment_id === item);
  const failed = data?.status === "failed";
  const close = () => setItem(null);
  const history = row
    ? [row.state, "Deploying", "Pending"].map((state, i) => ({
        id: String(i),
        name: state,
        tone: i ? "busy" : row.tone,
        state,
        actor: i === 2 ? row.by : "Engine",
        when: row.when,
      }))
    : [];

  const crumbs = [{ label: "Deployments", href: "#deployments", onClick: close }];
  if (row) crumbs.push({ label: row.name });

  const panel = row && (
    <Panel
      key={row.id}
      tone={row.tone}
      title={row.name}
      state={row.state}
      onClose={close}
      actions={<Button onClick={() => setNote("Started a new deployment.")}>Retrigger</Button>}
      tabs={[
        { id: "overview", label: "Overview", href: `#${row.id}/overview` },
        { id: "history", label: "History", count: history.length, href: `#${row.id}/history` },
      ]}
      tab={tab}
      onTab={setTab}
      flush={tab === "history"}
    >
      {tab === "history" ? (
        <DataTable {...lists.history} rows={history} rowKey={(entry) => entry.id} />
      ) : (
        <>
          {failed && (
            <Banner
              tone="fail"
              title="worker did not start"
              text={data.failure_reason}
              action={<Button onClick={() => setNote("Opening the worker logs.")}>Open worker logs</Button>}
            />
          )}
          <Facts
            items={[
              { label: "Cluster", value: row.cluster, href: `#${row.cluster}` },
              { label: "Workflow run", value: failed ? "Run 1179" : "", href: failed ? "#run/1179" : undefined },
              { label: "Repository", value: data.audit_history[0].triggering_repo },
              { label: "Branch", value: data.audit_history[0].triggering_branch },
              { label: "Commit", value: row.commit, mono: true },
              { label: "Profile", value: row.sub, href: `#config/${row.sub}` },
              { label: "Deployed by", value: row.by },
              { label: "Finished", value: failed ? "22 Dec 2026, 07:32" : "" },
            ]}
          />
          <Section title="Images">
            <DataTable
              label="Images"
              embed
              columns={[
                { key: "name", label: "Service", kind: "name", width: 248 },
                { key: "image", label: "Image", kind: "mono" },
              ]}
              rows={Object.entries(data.resolved_images).map(([name, image]) => ({
                id: name,
                name,
                image,
                tone: !failed ? "none" : name === "worker" ? "fail" : "ok",
                state: !failed ? "" : name === "worker" ? "Failed" : "Ready",
              }))}
              rowKey={(entry) => entry.id}
            />
          </Section>
        </>
      )}
    </Panel>
  );

  return (
    <Shell theme={theme} onTheme={onTheme} current="deployments" crumbs={crumbs}>
      <DrillDown
        list={(cover) => (
          <DataTable
            {...lists.deployments}
            rowKey={(entry) => entry.id}
            cover={cover}
            selectedKey={item}
            onOpen={(next) => {
              setItem(next.id);
              setTab("overview");
            }}
          />
        )}
        panels={[panel]}
      />
      <Notice text={note} onDismiss={() => setNote("")} />
    </Shell>
  );
}
