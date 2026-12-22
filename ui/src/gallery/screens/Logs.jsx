import { useState } from "preact/hooks";
import { ClusterDemo } from "../demo.jsx";
import { logs } from "../sample.js";

// `&lines=20000` shows a long log, to try how fast it is.
const asked = Number(new URLSearchParams(location.search).get("lines"));
const long = asked
  ? Array.from({ length: asked }, (_, i) => `2026-12-22T09:10:00.000Z INFO GET /v1/orders/${i} 200 in 12ms`).join("\n")
  : logs;

/** The same number of lines, moved on by five: what a Refresh of a running pod gives. */
const moved = (text, by) => {
  if (!by) return text;
  const added = Array.from({ length: by }, (_, i) => `2026-12-22T09:30:00.000Z INFO Request ${i + 1} after the refresh`);
  return [...text.split("\n").slice(by), ...added].join("\n");
};

export default function Logs(props) {
  const [by, setBy] = useState(0);
  return (
    <ClusterDemo
      {...props}
      log={moved(long, by)}
      onRefresh={() => setBy((n) => n + 5)}
      start={{ tab: "pods", pod: "api-6d9f7c8b5-x2k4q", ptab: "logs" }}
    />
  );
}
