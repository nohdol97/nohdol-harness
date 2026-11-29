// Refetch policy fed to react-query `refetchInterval` (spec R4, C37).

export const REFETCH_MS = 30_000;

export function refetchInterval(input: { appState: string; visible: boolean }): number | false {
  return input.appState === "active" && input.visible ? REFETCH_MS : false;
}
