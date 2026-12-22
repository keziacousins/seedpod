import "./lib/leave-guard.js"; // first: its popstate listener must be before that of the router
import Router, { route as go } from "preact-router";
import { useEffect, useState } from "preact/hooks";
import { fleetUrl } from "./fleet/routes.js";
import { whenFree } from "./lib/leave-guard.js";
import { live } from "./lib/useLive.js";
import { useTheme } from "./kit/index.js";
import { apiClient } from "./lib/api-client";
import { eventStore } from "./lib/event-store";
import { sseClient } from "./lib/sse-client";
import { Login } from "./login/Login.jsx";
import { Shell } from "./shell/Shell.jsx";
import { findPage } from "./shell/pages.js";

/**
 * The one child of the router, for every URL. preact-router unmounts a page when the next URL matches another pattern,
 * so the pages, whose lists must survive that, read the URL themselves (`shell/pages.js`).
 */
function Main({ url, ...shell }) {
  const found = findPage(url);
  const redirect = found ? found.route.redirect : fleetUrl();
  // Not a layout effect: on the first load that runs before the router listens, and the router then ignores it.
  useEffect(() => {
    if (redirect) go(redirect, true);
  }, [redirect]);

  return (
    <Shell section={found?.section || "fleet"} {...shell}>
      {!redirect && <found.Page key={found.section} route={found.route} />}
    </Shell>
  );
}

/**
 * The key that the screen is of, or null for the login. It follows the stored key, which changes on log in and log out,
 * in this tab or another, and when the server refuses it. While the page holds something that would be lost, such as a
 * new key that is shown once, the screen stays until that is let go.
 */
function useSession() {
  const [key, setKey] = useState(() => apiClient.getToken());
  const follow = () => whenFree(() => setKey(apiClient.getToken()));

  useEffect(() => {
    // Before the connection opens, so that it misses no event.
    eventStore.initialize(sseClient);
    const stored = (event) => (event.key === "auth_token" || event.key === null) && follow();
    const stopRejected = apiClient.onRejected(follow);
    window.addEventListener("storage", stored);
    return () => {
      stopRejected();
      window.removeEventListener("storage", stored);
    };
  }, []);

  useEffect(() => {
    if (!key) return undefined;
    sseClient.connect(key);
    return () => {
      sseClient.disconnect();
      live.reset();
      eventStore.reset();
    };
  }, [key]);

  const enter = (token) => {
    apiClient.setToken(token);
    follow();
  };
  const leave = () => {
    // The next person starts at the Fleet, not at the last one's page and filter. A refused key keeps the address.
    window.history.replaceState(null, "", fleetUrl());
    enter(null);
  };
  return { key, enter, leave };
}

export function App() {
  const { key, enter, leave } = useSession();
  const { theme, toggleTheme } = useTheme();

  if (!key) return <Login onLogin={enter} theme={theme} />;
  return (
    // A new router for another key, so that everything is read again.
    <Router key={key}>
      <Main default theme={theme} onTheme={toggleTheme} onLogout={leave} />
    </Router>
  );
}
