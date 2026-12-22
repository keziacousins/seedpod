import { useEffect, useState } from "preact/hooks";

/** The time in ms, new once a minute. "Time left" counts down with it, without a request. */
export function useMinute() {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60000);
    return () => clearInterval(timer);
  }, []);
  return now;
}
