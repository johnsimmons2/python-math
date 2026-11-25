import { createContext, useContext } from "react";
import type { CollectionParams } from "../workspace";

/** State of the collection tab that contains the current inner (sub-tab) panel. */
export type TabCtx = {
  tabId: string;
  params: CollectionParams;
  update: (patch: Partial<CollectionParams>) => void;
};

export const TabContext = createContext<TabCtx | null>(null);

export function useTab(): TabCtx {
  const c = useContext(TabContext);
  if (!c) throw new Error("useTab outside a collection tab");
  return c;
}
