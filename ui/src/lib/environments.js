/** The words for an environment, as `GET /api/environments` sends it. */
export function environmentLabel(env) {
  const name = env.name.charAt(0).toUpperCase() + env.name.slice(1);
  return env.key_class === "PROD" ? `${name} 🔒` : name;
}
