import { ClusterDemo } from "../demo.jsx";

export default function Environment(props) {
  return <ClusterDemo {...props} start={{ tab: "pods", pod: "api-6d9f7c8b5-x2k4q", ptab: "env" }} />;
}
