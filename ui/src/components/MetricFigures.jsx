import { Sparkline } from "./Sparkline";
import {
  NO_DATA,
  PRESSURE_LIMITS,
  countValues,
  formatBytes,
  formatLoad,
  formatMillicores,
  formatPercent,
  formatUsedOfTotal,
  hasFigures,
  isStale,
  swapText,
  toneFor,
} from "../lib/metrics";
import { formatDateTime } from "../lib/time-utils";

/**
 * The figures of DR-0063's views. "No data" is shown as those words, never as a zero.
 *
 * - `MetricsStatus`: what to say about the answer itself (failed refresh, old figures, collector off).
 * - `FigureCell`: one figure with its line: a value, a small line for the hour.
 * - `MachineFigures`: an instance, a cluster or a node: CPU, memory, swap, memory pressure (+ load, disk).
 * - `WorkloadFigures`: a pod or a container: CPU, memory, swap.
 * - `overviewCells(entry, response)`: the four cells a table row of the overview and the node table share.
 */

export function MetricsStatus({ metrics }) {
  const { data, error, lastOkAt, intervalSeconds } = metrics;
  const stale = error && data;
  const old = !error && data && isStale(lastOkAt, Date.now(), intervalSeconds);
  return (
    <>
      {error && !data && <div className="metrics-note metrics-note-error">Figures not available: {error}</div>}
      {stale && (
        <div className="metrics-note metrics-note-error">
          Could not refresh: {error}. These figures are from {formatDateTime(new Date(lastOkAt).toISOString())}.
        </div>
      )}
      {old && <div className="metrics-note">These figures are old.</div>}
      {data && data.collecting === false && (
        <div className="metrics-note">
          The collector is not running. It is off, or seedpod started a moment ago. There is no data until it runs.
        </div>
      )}
    </>
  );
}

export function FigureCell({ text, tone = "none", series, field, response, label, max }) {
  // One "no data" is enough: the words stand for the value and the line.
  const drawLine = series && (text !== NO_DATA || countValues(series, field) > 0);
  return (
    <div className="figure-cell">
      <span className={`figure-value figure-${tone}`}>{text}</span>
      {drawLine && <Sparkline series={series} field={field} response={response} label={label} max={max} tone={tone === "none" ? "ok" : tone} />}
    </div>
  );
}

function Row({ label, children, detail }) {
  return (
    <div className="figure-row">
      <span className="figure-label">{label}</span>
      <div className="figure-body">
        {children}
        {detail && <span className="figure-detail">{detail}</span>}
      </div>
    </div>
  );
}

/** The cells every machine row has. `entry` is an instance, a cluster, or a node of one. */
export function overviewCells(entry, response) {
  const c = entry.current;
  return {
    cpu: (
      <FigureCell text={formatPercent(c && c.cpu_percent)} tone={toneFor(c && c.cpu_percent)} series={entry.series} field="cpu_percent" response={response} label="CPU" />
    ),
    memory: (
      <FigureCell text={formatPercent(c && c.memory_percent)} tone={toneFor(c && c.memory_percent)} series={entry.series} field="memory_percent" response={response} label="Memory" />
    ),
    swap: (
      <FigureCell text={swapText(c)} tone={toneFor(c && c.swap_percent)} series={entry.series} field="swap_percent" response={response} label="Swap" />
    ),
    pressure: (
      <FigureCell
        text={formatPercent(c && c.pressure_percent)}
        tone={toneFor(c && c.pressure_percent, PRESSURE_LIMITS)}
        series={entry.series}
        field="pressure_percent"
        response={response}
        label="Memory pressure"
      />
    ),
  };
}

export function MachineFigures({ entry, response, kind = "machine" }) {
  if (!entry) return <div className="metric-nodata-block">{NO_DATA}</div>;
  const c = entry.current;
  const isInstance = kind === "instance";
  return (
    <div className="figure-list">
      {!hasFigures(c) && (
        <div className="metric-nodata-block">
          {NO_DATA}
          {entry.sampled_at ? `. Last tried ${formatDateTime(entry.sampled_at)}.` : ". Nothing has been read yet."}
        </div>
      )}
      <Row label="CPU">
        <FigureCell text={formatPercent(c && c.cpu_percent)} tone={toneFor(c && c.cpu_percent)} series={entry.series} field="cpu_percent" response={response} label="CPU" />
      </Row>
      <Row label="Memory" detail={c ? formatUsedOfTotal(c.memory_used_bytes, c.memory_total_bytes) : null}>
        <FigureCell text={formatPercent(c && c.memory_percent)} tone={toneFor(c && c.memory_percent)} series={entry.series} field="memory_percent" response={response} label="Memory" />
      </Row>
      <Row label="Swap" detail={c && c.swap_total_bytes > 0 ? formatUsedOfTotal(c.swap_used_bytes, c.swap_total_bytes) : null}>
        <FigureCell text={swapText(c)} tone={toneFor(c && c.swap_percent)} series={entry.series} field="swap_percent" response={response} label="Swap" />
      </Row>
      <Row label="Memory pressure">
        <FigureCell
          text={formatPercent(c && c.pressure_percent)}
          tone={toneFor(c && c.pressure_percent, PRESSURE_LIMITS)}
          series={entry.series}
          field="pressure_percent"
          response={response}
          label="Memory pressure"
        />
      </Row>
      {isInstance && (
        <Row label="Load (1 min)">
          <FigureCell text={formatLoad(c && c.load1)} series={entry.series} field="load1" response={response} label="Load" max="auto" />
        </Row>
      )}
      {isInstance && (
        <Row label="Disk (/)" detail={c ? formatUsedOfTotal(c.disk_used_bytes, c.disk_total_bytes) : null}>
          <FigureCell text={formatPercent(c && c.disk_percent)} tone={toneFor(c && c.disk_percent)} series={entry.series} field="disk_percent" response={response} label="Disk" />
        </Row>
      )}
    </div>
  );
}

export function WorkloadFigures({ entry, response }) {
  if (!entry) return <div className="metric-nodata-block">{NO_DATA}</div>;
  const c = entry.current;
  const anyFigure = c && [c.cpu_millicores, c.memory_bytes, c.swap_bytes].some((v) => typeof v === "number");
  return (
    <div className="figure-list">
      {!anyFigure && (
        <div className="metric-nodata-block">
          {NO_DATA}
          {entry.sampled_at ? `. Last read ${formatDateTime(entry.sampled_at)}.` : "."}
        </div>
      )}
      <Row label="CPU">
        <FigureCell text={formatMillicores(c && c.cpu_millicores)} series={entry.series} field="cpu_millicores" response={response} label="CPU" max="auto" />
      </Row>
      <Row label="Memory">
        <FigureCell text={formatBytes(c && c.memory_bytes)} series={entry.series} field="memory_bytes" response={response} label="Memory" max="auto" />
      </Row>
      <Row label="Swap">
        <FigureCell text={formatBytes(c && c.swap_bytes)} series={entry.series} field="swap_bytes" response={response} label="Swap" max="auto" />
      </Row>
    </div>
  );
}
