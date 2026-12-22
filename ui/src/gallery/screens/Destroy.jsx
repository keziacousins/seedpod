import { ClusterDemo } from "../demo.jsx";

export default function Destroy(props) {
  return <ClusterDemo {...props} start={{ destroy: true }} />;
}
