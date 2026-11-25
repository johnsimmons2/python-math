// Tab header renderers shared by the outer and inner docks.
import { DockviewDefaultTab, type IDockviewHeaderActionsProps, type IDockviewPanelHeaderProps } from "dockview-react";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { collectionTabs, openCompare } from "../workspace";

/** Right-click menu for a collection tab: compare it against another open collection tab. */
function TabMenu({ x, y, panel, onClose }: { x: number; y: number; panel: IDockviewPanelHeaderProps; onClose: () => void }) {
  const others = collectionTabs().filter((t) => t.id !== panel.api.id);
  useEffect(() => {
    const close = () => onClose();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("pointerdown", close);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", close);
      window.removeEventListener("keydown", onKey);
    };
  }, []);
  return createPortal(
    <div
      className="ctx-menu"
      style={{ left: Math.min(x, window.innerWidth - 300), top: Math.min(y, window.innerHeight - 40 - others.length * 30) }}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div className="ctx-head">Compare “{panel.api.title}” to…</div>
      {others.length === 0 && <div className="ctx-item muted">Open another collection tab to compare against.</div>}
      {others.map((t) => (
        <button
          key={t.id}
          className="ctx-item"
          onClick={() => {
            openCompare(panel.api.id, t.id);
            onClose();
          }}
        >
          {t.title}
        </button>
      ))}
      <div className="ctx-sep" />
      <button
        className="ctx-item"
        onClick={() => {
          panel.api.close();
          onClose();
        }}
      >
        Close tab
      </button>
    </div>,
    document.body,
  );
}

/** Default tab plus middle-click to close, and a right-click menu on collection tabs. */
export function ClosableTab(props: IDockviewPanelHeaderProps) {
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const isCollection = props.api.component === "collection";
  return (
    <>
      <DockviewDefaultTab
        {...props}
        onMouseDown={(e) => {
          if (e.button === 1) e.preventDefault(); // stop the browser's autoscroll cursor
        }}
        onAuxClick={(e) => {
          if (e.button === 1) {
            e.preventDefault();
            e.stopPropagation();
            props.api.close();
          }
        }}
        onContextMenu={(e) => {
          if (!isCollection) return;
          e.preventDefault();
          setMenu({ x: e.clientX, y: e.clientY });
        }}
      />
      {menu && <TabMenu x={menu.x} y={menu.y} panel={props} onClose={() => setMenu(null)} />}
    </>
  );
}

/** A tab that cannot be closed (the list view inside a collection tab). */
export function FixedTab(props: IDockviewPanelHeaderProps) {
  return <DockviewDefaultTab {...props} hideClose />;
}

/** Inner-dock group actions: maximize a group to fill the whole outer tab, or restore. */
export function InnerGroupActions(props: IDockviewHeaderActionsProps) {
  const [maximized, setMaximized] = useState(props.containerApi.hasMaximizedGroup());
  useEffect(() => {
    const d = props.containerApi.onDidMaximizedGroupChange(() => setMaximized(props.containerApi.hasMaximizedGroup()));
    return () => d.dispose();
  }, [props.containerApi]);
  return (
    <div className="group-actions">
      <button
        title={maximized ? "Restore split view" : "Fill the whole tab"}
        onClick={() => {
          if (maximized) props.containerApi.exitMaximizedGroup();
          else if (props.activePanel) props.containerApi.maximizeGroup(props.activePanel);
        }}
      >
        {maximized ? "⤡" : "⤢"}
      </button>
    </div>
  );
}
