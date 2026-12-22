import "./lib/leave-guard.js"; // first: its popstate listener must be before that of the router
import Router, { route as go } from "preact-router";
import { useEffect, useState } from "preact/hooks";
import { fleetUrl } from "./fleet/routes.js";
import { live } from "./lib/useLive.js";
import { useTheme } from "./kit/index.js";
import { apiClient } from "./lib/api-client";
import { eventStore } from "./lib/event-store";
import { sseClient } from "./lib/sse-client";
import { Login } from "./pages/Login";
import { OldPages } from "./shell/OldPages.jsx";
import { Shell } from "./shell/Shell.jsx";
import { findPage } from "./shell/pages.js";
import { describePage } from "./shell/sections.js";
import "./styles/app.css";

/**
 * The one child of the router, for every URL. preact-router unmounts a page when the next URL matches another pattern,
 * so the rebuilt pages, whose lists must survive that, read the URL themselves (`shell/pages.js`).
 */
function Main({ url, ...shell }) {
  const rebuilt = findPage(url);
  const old = rebuilt ? null : describePage(url);
  const redirect = rebuilt ? rebuilt.route.redirect : !old && fleetUrl();
  // Not a layout effect: on the first load that runs before the router listens, and the router then ignores it.
  useEffect(() => {
    if (redirect) go(redirect, true);
  }, [redirect]);

  let page = null;
  if (rebuilt) page = <rebuilt.Page key={rebuilt.section} route={rebuilt.route} />;
  else if (old) page = <OldPages url={url} crumbs={old.crumbs} />;

  return (
    <Shell section={(rebuilt || old)?.section || "fleet"} {...shell}>
      {!redirect && page}
    </Shell>
  );
}

export function App() {
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const { theme, toggleTheme } = useTheme();

  useEffect(() => {
    // Before the connection opens, so that it misses no event.
    eventStore.initialize(sseClient);
    const token = apiClient.getToken();
    if (token) {
      setIsAuthenticated(true);
      sseClient.connect(token);
    }
    return () => sseClient.disconnect();
  }, []);

  const handleLogin = (token) => {
    setIsAuthenticated(true);
    sseClient.connect(token);
  };
  const handleLogout = () => {
    apiClient.setToken(null);
    sseClient.disconnect();
    live.reset();
    setIsAuthenticated(false);
  };

  if (!isAuthenticated) {
    return (
      <div class={theme}>
        <div class="sp-old">
          <Login onLogin={handleLogin} theme={theme} />
        </div>
      </div>
    );
  }
  return (
    <Router>
      <Main default theme={theme} onTheme={toggleTheme} onLogout={handleLogout} />
    </Router>
  );
}
