import { NotImplementedError } from "../../shared/not-implemented";

// Query keys without the host id (spec R40, D65): one queryClient per host bundle. #46 T0 stub — T2 moves
// `keys` here from client/query.ts and drops the host argument.

export const keys = {
  all(): readonly unknown[] {
    throw new NotImplementedError("C70");
  },
  overview(): readonly unknown[] {
    throw new NotImplementedError("C70");
  },
  epic(repo: string, issue: number): readonly unknown[] {
    throw new NotImplementedError("C70");
  },
  approvals(): readonly unknown[] {
    throw new NotImplementedError("C70");
  },
  preview(repo: string, issue: number): readonly unknown[] {
    throw new NotImplementedError("C70");
  },
  control(agentId: string): readonly unknown[] {
    throw new NotImplementedError("C70");
  },
};
