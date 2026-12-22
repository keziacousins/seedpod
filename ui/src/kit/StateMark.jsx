const SEED = "M3.02 12.18A6.5 3.8 -40 1 1 12.98 3.82A6.5 3.8 -40 1 1 3.02 12.18Z";

// State is a shape first and a colour second (S2).
const SHAPES = {
  ok: { fill: SEED },
  busy: { fill: "M3.02 12.18A6.5 3.8 -40 0 0 12.98 3.82Z", stroke: SEED },
  warn: { fill: "M2.2 11.2A6.5 3.8 -40 0 1 12.1 2.8ZM3.9 13.2A6.5 3.8 -40 0 0 13.8 4.8Z" },
  fail: { stroke: `${SEED}M3 3L13 13` },
  idle: { stroke: SEED },
};

/** Pass `label` only where the state is not also written next to the mark. Tone "none" draws nothing (S3). */
export function StateMark({ tone, label }) {
  const shape = SHAPES[tone];
  if (!shape) return null;
  const name = label ? { role: "img", "aria-label": label } : { "aria-hidden": "true" };
  return (
    <svg class={`sp-mark sp-t-${tone}`} viewBox="0 0 16 16" {...name}>
      {shape.fill && <path d={shape.fill} fill="currentColor" />}
      {shape.stroke && <path d={shape.stroke} fill="none" stroke="currentColor" stroke-width="1.4" />}
    </svg>
  );
}
