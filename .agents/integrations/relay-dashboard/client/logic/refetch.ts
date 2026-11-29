import { NotImplementedError } from "../../shared/not-implemented";

// Refetch policy fed to react-query `refetchInterval` (spec R4, C37).

export function refetchInterval(input: { appState: string; visible: boolean }): number | false {
  throw new NotImplementedError("C37");
}
