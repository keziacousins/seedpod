import { API_BASE_URL } from "../lib/api-client.js";

const WAIT_MS = 15000;
const REFUSED = "Seedpod did not accept that key. Check it and try again.";

/**
 * Asks the server about a key that is not stored yet, and returns it trimmed. `GET /api/environments` takes any valid
 * key, whatever it may do. A failure says which it was: the key, no answer, or the server.
 */
export async function checkKey(typed) {
  const key = typed.trim();
  if (!key) throw new Error("Enter your API key.");
  // A header cannot carry other characters, and no key has a space.
  if (/[^\x21-\x7e]/.test(key)) throw new Error(REFUSED);
  let response;
  try {
    response = await fetch(`${API_BASE_URL}/api/environments`, {
      headers: { Authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(WAIT_MS),
    });
  } catch {
    throw new Error("Seedpod did not answer. Check your connection and try again.");
  }
  if (response.status === 401) throw new Error(REFUSED);
  if (!response.ok) throw new Error(`Seedpod could not check the key (HTTP ${response.status}). Try again.`);
  return key;
}
