import { MiniEventHud } from "../components/MiniEventHud";

/** The live events, which were behind the "Connected" button. The rebuilt page comes later. */
export function Activity() {
  return (
    <div className="page activity-page">
      <h2>Activity</h2>
      <MiniEventHud />
    </div>
  );
}
