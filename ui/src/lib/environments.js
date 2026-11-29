// The environments a form may offer, from GET /api/environments (DR-0059 decision 5). The
// server's list is the only one: it holds the project environments from config/environments.yml.
import { useEffect, useState } from "preact/hooks";
import { apiClient } from "./api-client";

export function environmentLabel(env) {
  const name = env.name.charAt(0).toUpperCase() + env.name.slice(1);
  return env.key_class === "PROD" ? `${name} 🔒` : name;
}

// `[environments, error]`. `environments` is [] until the list arrives.
export function useEnvironments() {
  const [environments, setEnvironments] = useState([]);
  const [error, setError] = useState(null);
  useEffect(() => {
    apiClient
      .get("/api/environments")
      .then((data) => setEnvironments(data.environments))
      .catch((err) => setError(err.message));
  }, []);
  return [environments, error];
}
