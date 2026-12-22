import { ClusterDemo } from "../demo.jsx";

export default function Offline(props) {
  return <ClusterDemo {...props} live="reconnecting" />;
}
