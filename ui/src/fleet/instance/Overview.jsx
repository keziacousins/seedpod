import { route as go } from "preact-router";
import { useMetrics } from "../../hooks/useMetrics.js";
import { Banner, Button, Facts, Gauges, Section, useSlow } from "../../kit/index.js";
import { NO_SWAP, PRESSURE_LIMITS, formatLoad, formatUsedOfTotal, metricsUrl, num } from "../../lib/metrics.js";
import { formatDuration } from "../../lib/time-utils.js";
import { formatWhen, timeLeft } from "../../lib/format.js";
import { metricsNotes } from "../data.js";
import { useMinute } from "../../lib/useMinute.js";
import { ESTIMATE_NOTE, sizeFacts } from "../size.js";
import { failureTitle, sizeText } from "./model.js";

function factsOf(instance, now) {
  const over = ["destroying", "destroyed"].includes(instance.status);
  // "6h 30m left", or "Expired". Nothing once it is being destroyed, or when there is no time to count to.
  const left = ({ left: text }) => (text && text !== "Expired" ? `${text} left` : text);
  const lease = over ? {} : timeLeft(instance.expires_at, now, "");
  const hard = over ? {} : timeLeft(instance.hard_expires_at, now, "");
  return [
    { label: "Lease", value: left(lease), tone: lease.leftTone },
    { label: "Hard limit", value: left(hard), tone: hard.leftTone },
    { label: "Address", value: instance.address, mono: true, copy: true },
    { label: "Provider", value: instance.provider },
    { label: "Template", value: instance.template },
    ...sizeFacts(instance, { requested: sizeText(instance) }),
    { label: "Owner", value: instance.owner_key_id === null ? "" : `Key ${instance.owner_key_id}` },
    { label: "Environment", value: instance.environment },
    { label: "Lease length", value: formatDuration(instance.lease_seconds) },
    { label: "Lease ends", value: formatWhen(instance.expires_at) },
    { label: "Hard limit ends", value: formatWhen(instance.hard_expires_at) },
    { label: "Created", value: formatWhen(instance.created_at) },
    { label: "Updated", value: formatWhen(instance.updated_at) },
    instance.destroyed_at && { label: "Destroyed", value: formatWhen(instance.destroyed_at) },
    { label: "ID", value: instance.id, mono: true, copy: true },
  ].filter(Boolean);
}

/** The six figures of a machine. A figure that is not there says "no data", and no swap is an answer (S5). */
function gaugesOf(entry, response, instance) {
  const current = entry?.current || {};
  const series = entry?.series;
  const item = (label, field, detail, more) => ({ label, value: num(current[field]), series, field, response, detail, ...more });
  const used = (part, total) => (num(total) === null ? "" : formatUsedOfTotal(part, total));
  const swap = item("Swap", "swap_percent", used(current.swap_used_bytes, current.swap_total_bytes));
  if (current.swap_total_bytes === 0) Object.assign(swap, { value: 0, text: NO_SWAP, detail: "", series: undefined });
  const load = num(current.load1);
  return [
    item("CPU", "cpu_percent", `${instance.vcpu} vCPU`),
    item("Memory", "memory_percent", used(current.memory_used_bytes, current.memory_total_bytes)),
    swap,
    item("Memory pressure", "pressure_percent", "Time stalled on memory", { limits: PRESSURE_LIMITS }),
    item("Load", "load1", "1 minute average", { text: load === null ? undefined : formatLoad(load), max: "auto" }),
    item("Disk", "disk_percent", used(current.disk_used_bytes, current.disk_total_bytes)),
  ];
}

function Usage({ instance }) {
  const metrics = useMetrics(metricsUrl({ instance: instance.id }));
  const now = useMinute();
  const slow = useSlow(metrics.loading);
  const entry = metrics.data?.instances[0];
  const notes = metricsNotes(metrics, Math.max(now, metrics.lastOkAt || 0));
  if (entry && !entry.current && entry.sampled_at) notes.push(`The last try to read them was at ${formatWhen(entry.sampled_at)}.`);
  return (
    <Section title="Usage, last hour">
      {slow && <p class="sp-intro">Loading</p>}
      {notes.map((note) => (
        <p key={note} class="sp-intro">
          {note}
        </p>
      ))}
      {!metrics.loading && <Gauges items={gaugesOf(entry, metrics.data, instance)} />}
    </Section>
  );
}

export function Overview({ id, instance, links }) {
  const now = useMinute();
  return (
    <>
      {instance.failure_reason && (
        <Banner
          title={failureTitle(instance.status)}
          text={instance.failure_reason}
          action={<Button onClick={() => go(links.instance(id, "history"))}>State history</Button>}
        />
      )}
      <Facts items={factsOf(instance, now)} />
      {instance.price_estimated && <p class="sp-intro">{ESTIMATE_NOTE}</p>}
      {instance.status !== "destroyed" && <Usage instance={instance} />}
    </>
  );
}
