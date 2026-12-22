import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Icon, Segments, StateMark, Tag, UsageLine, iconNames, usageTone } from "../../kit/index.js";
import { NO_DATA, formatPercent } from "../../lib/metrics.js";
import { metrics } from "../sample.js";

const TYPE = [
  ["58%", "sp-gallery-figure", "Usage figures", "24 / 30, semibold"],
  ["dev-stack", "sp-title", "Panel titles", "18 / 24, semibold"],
  ["Pods that need attention", "sp-gallery-strong", "Names, section titles", "14 / 20, semibold"],
  ["Destroy scheduled", "", "Everything else", "14 / 20"],
  ["Cluster, 3 nodes", "sp-gallery-second", "Second line in a name cell", "12 / 16"],
  ["6d9f7c8b5-x2k4q 0O 1lI", "sp-mono", "IDs, hashes, images, logs", "Mono 13 / 20"],
];

const MARKS = [
  ["ok", "Healthy", "active, succeeded, a running pod"],
  ["busy", "In progress", "new, pending, provisioning, deploying, a running workflow"],
  ["warn", "Needs attention", "destroy-scheduled, blocked, compensating, zombie"],
  ["fail", "Failed", "failed, destroy-failed, cancelled"],
  ["idle", "Ended", "destroyed, superseded, rejected"],
];

const COLOURS = [
  ["ground", "Navigation, wells, logs"],
  ["surface", "Lists and panels"],
  ["raised", "Hover, chosen option"],
  ["select", "Open row"],
  ["line", "Row lines"],
  ["ink", "Text"],
  ["ink2", "Labels"],
  ["ink3", "Hints, units"],
  ["link", "Links, main action"],
  ["ok", "Healthy"],
  ["busy", "In progress"],
  ["warn", "Needs attention"],
  ["fail", "Failed"],
];

function Colours({ theme }) {
  const ref = useRef(null);
  const [values, setValues] = useState({});
  useLayoutEffect(() => {
    const style = getComputedStyle(ref.current);
    setValues(Object.fromEntries(COLOURS.map(([name]) => [name, style.getPropertyValue(`--${name}`)])));
  }, [theme]);
  return (
    <section ref={ref}>
      <h2 class="sp-title">Colour, {theme}</h2>
      <div class="sp-gallery-swatches">
        {COLOURS.map(([name, use]) => (
          <div key={name}>
            <span class={`sp-gallery-swatch sp-gallery-${name}`} />
            <div>
              <b>{name}</b>
              <small>{use}</small>
            </div>
            <span class="sp-mono">{values[name]}</span>
          </div>
        ))}
      </div>
    </section>
  );
}

const machine = (slug) => [...metrics.clusters, ...metrics.instances].find((entry) => entry.slug === slug);

const figureTone = (value) => {
  const tone = usageTone(value);
  return value !== null && tone === "none" ? "" : `sp-t-${tone}`;
};

function Figure({ slug, field, label }) {
  const { current, series } = machine(slug);
  const value = current ? current[field] : null;
  return (
    <span class="sp-gallery-fig">
      <span class={`sp-num ${figureTone(value)}`}>{formatPercent(value)}</span>
      <UsageLine series={series} field={field} response={metrics} value={value} label={label} />
    </span>
  );
}

export default function Foundations({ theme, onTheme }) {
  const [group, setGroup] = useState("all");
  const web = machine("web-preview");
  return (
    <main class="sp-gallery" tabIndex={0} aria-label="Foundations">
      <section>
        <h1 class="sp-title">Type: Atkinson Hyperlegible Next and Mono</h1>
        <div>
          {TYPE.map(([text, look, use, size]) => (
            <div key={use} class="sp-gallery-row">
              <div class={look}>{look === "sp-gallery-strong" ? <b>{text}</b> : text}</div>
              <div class="sp-gallery-use">{use}</div>
              <div class="sp-gallery-size sp-num">{size}</div>
            </div>
          ))}
        </div>
      </section>

      <section>
        <h2 class="sp-title">Seed marks: shape first, colour second</h2>
        <div>
          {MARKS.map(([tone, name, statuses]) => (
            <div key={tone} class="sp-gallery-row">
              <div class="sp-gallery-mark">
                <StateMark tone={tone} />
              </div>
              <div class="sp-gallery-state">{name}</div>
              <div>{statuses}</div>
              <StateMark tone={tone} label={name} />
            </div>
          ))}
        </div>
      </section>

      <Colours theme={theme} />

      <div class="sp-gallery-stack">
        <section>
          <h2 class="sp-title">Buttons</h2>
          <div class="sp-gallery-wrap">
            <Button kind="primary">Create instance</Button>
            <Button>Extend time</Button>
            <Button kind="danger">Destroy</Button>
            <Button kind="quiet" onClick={onTheme}>
              Change theme
            </Button>
            <Button kind="quiet" icon="close" label="Close panel" />
            <Button disabled>Create snapshot</Button>
            <Button href="?">All screens</Button>
          </div>
          <p>One filled button at most. This one is for the confirm dialog of something that destroys:</p>
          <div class="sp-gallery-wrap">
            <Button kind="fill">Destroy cluster</Button>
          </div>
        </section>

        <section>
          <h2 class="sp-title">Filter and choice</h2>
          <div class="sp-gallery-wrap">
            <input class="sp-field" type="search" aria-label="Filter fleet" placeholder="Filter fleet" />
            <Segments
              label="Show"
              value={group}
              onChange={setGroup}
              options={[
                { id: "all", label: "All", count: 8 },
                { id: "clusters", label: "Clusters", count: 4 },
                { id: "instances", label: "Instances", count: 4 },
              ]}
            />
          </div>
        </section>

        <section>
          <h2 class="sp-title">Tags</h2>
          <div class="sp-gallery-wrap">
            <Tag>postgres</Tag>
            <Tag>keycloak</Tag>
            <Tag mono>app=api</Tag>
          </div>
        </section>

        <section>
          <h2 class="sp-title">Usage lines</h2>
          <div class="sp-gallery-wrap">
            <Figure slug="dev-stack" field="cpu_percent" label="CPU" />
            <Figure slug="web-preview" field="cpu_percent" label="CPU" />
            <Figure slug="web-preview" field="memory_percent" label="Memory" />
            <Figure slug="orders-preview" field="cpu_percent" label="CPU" />
          </div>
          <p>Grey until the figure reaches its limit. A figure that could not be read says “{NO_DATA}”.</p>
          <div class={`sp-gallery-figure ${figureTone(web.current.memory_percent)}`}>{formatPercent(web.current.memory_percent)}</div>
          <UsageLine
            size="gauge"
            series={web.series}
            field="memory_percent"
            response={metrics}
            value={web.current.memory_percent}
            label="Memory"
          />
        </section>

        <section>
          <h2 class="sp-title">Icons</h2>
          <div class="sp-gallery-wrap">
            {iconNames.map((name) => (
              <span key={name} class="sp-gallery-icon">
                <Icon name={name} />
                {name}
              </span>
            ))}
          </div>
        </section>
      </div>
    </main>
  );
}
