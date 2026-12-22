import { ClusterDemo } from "../demo.jsx";
import { logs } from "../sample.js";

// `&lines=20000` shows a long log, to try how fast it is.
const asked = Number(new URLSearchParams(location.search).get("lines"));
const long = asked
  ? Array.from({ length: asked }, (_, i) => `2026-12-22T09:10:00.000Z INFO GET /v1/orders/${i} 200 in 12ms`).join("\n")
  : logs;

export default function Logs(props) {
  return <ClusterDemo {...props} log={long} start={{ tab: "pods", pod: "api-6d9f7c8b5-x2k4q", ptab: "logs" }} />;
}
