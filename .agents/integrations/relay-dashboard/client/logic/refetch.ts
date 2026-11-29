// Refetch policy (spec R41, D66): every 10 s while the app is active, never otherwise. The preload runs on it,
// and so do queries the preload does not cover (a closed epic's detail) through react-query `refetchInterval`.

export const REFETCH_MS = 10_000;

export function refetchInterval(input: { appState: string }): number | false {
  return input.appState === "active" ? REFETCH_MS : false;
}
