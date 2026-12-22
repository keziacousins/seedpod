import { createPortal } from "preact/compat";
import { useContext, useEffect, useMemo, useState } from "preact/hooks";
import { useLive } from "../fleet/useLive.js";
import { AppShell, Notice } from "../kit/index.js";
import { ShellContext } from "./context.js";
import { NAV } from "./sections.js";

/**
 * The frame around every page: the nav, the breadcrumb, and one place over the stage for forms, dialogs and messages.
 * `section` is the id of the item in the nav. A page fills in the rest with `usePage`, `useNotify` and `Overlay`.
 */
export function Shell({ section, theme, onTheme, onLogout, children }) {
  const live = useLive();
  const [crumbs, setPage] = useState([]);
  const [notice, setNotice] = useState("");
  const [overlayHost, setOverlayHost] = useState(null);
  const context = useMemo(() => ({ setPage, setNotice, overlayHost }), [overlayHost]);
  useEffect(() => setNotice(""), [section]);

  return (
    <ShellContext.Provider value={context}>
      <div class={`sp ${theme}`}>
        <AppShell
          groups={NAV}
          current={section}
          crumbs={crumbs}
          live={live}
          theme={theme}
          onTheme={onTheme}
          onLogout={onLogout}
          overlay={
            <>
              <Notice text={notice} onDismiss={() => setNotice("")} />
              <div ref={setOverlayHost} />
            </>
          }
        >
          {children}
        </AppShell>
      </div>
    </ShellContext.Provider>
  );
}

/** Puts a `FormPanel` or a `ConfirmDialog` over the stage, from anywhere in a page (F1). Mount it to open it. */
export function Overlay({ children }) {
  const { overlayHost } = useContext(ShellContext);
  return overlayHost && createPortal(children, overlayHost);
}
