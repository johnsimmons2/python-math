// Tab header renderers shared by the outer and inner docks.
import { useEffect, useState } from "react";
import { DockviewDefaultTab, type IDockviewHeaderActionsProps, type IDockviewPanelHeaderProps } from "dockview-react";

/** Default tab plus middle-click to close. */
export function ClosableTab(props: IDockviewPanelHeaderProps) {
  return (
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
    />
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
