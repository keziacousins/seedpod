import { ClusterDemo } from "../demo.jsx";

export default function PodList(props) {
  return <ClusterDemo {...props} start={{ tab: "pods" }} />;
}
