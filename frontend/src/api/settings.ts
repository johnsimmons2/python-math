// App-wide settings (the Options tab). Loaded once, updated through saveSettings.
import { create } from "zustand";
import { api } from "./client";
import { useApp, values as objectValues } from "./live";

export type SettingInfo = {
  key: string;
  type: "int" | "float" | "bool" | "enum" | "str";
  default: any;
  min: number | null;
  max: number | null;
  choices: string[] | null;
  label: string;
  description: string;
  restart: boolean;
  unit: string;
  value: any;
};
export type SettingSection = { name: string; label: string; settings: SettingInfo[] };
type Payload = { sections: SettingSection[]; values: Record<string, any> };

type State = {
  sections: SettingSection[];
  values: Record<string, any>;
  /** bumped when a change can affect computed values, so views ask for them again */
  epoch: number;
};

export const useSettings = create<State>(() => ({ sections: [], values: {}, epoch: 0 }));

/** Current value of a setting, or the fallback before settings have loaded. */
export function useSetting<T>(key: string, fallback: T): T {
  return useSettings((s) => (s.values[key] ?? fallback) as T);
}
export function settingValue<T>(key: string, fallback: T): T {
  return (useSettings.getState().values[key] ?? fallback) as T;
}

export async function loadSettings() {
  useSettings.setState((await api.settings()) as Payload);
}

/** Save settings (null resets one to its default). Rejects with the server's message if invalid. */
export async function saveSettings(patch: Record<string, any>) {
  const res = (await api.putSettings(patch)) as Payload;
  useSettings.setState(res);
  if (Object.keys(patch).every((k) => k.startsWith("display.") || k.startsWith("engine."))) return;
  // limits and parameter defaults: default instances may have changed, limit errors are stale
  useApp.getState().setMeta(await api.meta());
  objectValues.dropErrors("limit");
  useSettings.setState((s) => ({ epoch: s.epoch + 1 }));
}
