// The characters Kubernetes makes random names of: no vowels, and no 0, 1 or 3.
const RANDOM = "[b-df-hj-np-tv-z2-9]";
const GENERATED = new RegExp(`^(.+?)-(${RANDOM}{5,10}-${RANDOM}{5}|\\d{6,}-${RANDOM}{5}|${RANDOM}{5}|\\d+)$`);

/**
 * `api-6d9f7c8b5-x2k4q` -> `["api", "6d9f7c8b5-x2k4q"]`, `db-0` -> `["db", "0"]`: the name people know, and what
 * Kubernetes put after it. A name with no such end comes back whole, with "".
 */
export function splitPodName(name) {
  const match = name.match(GENERATED);
  return match ? [match[1], match[2]] : [name, ""];
}
