// Query keys (spec R40, D65): no host id — each host evaluates its own bundle, so each host has one queryClient.

export const keys = {
  all: () => ["relay"] as const,
  overview: () => ["relay", "overview"] as const,
  epic: (repo: string, issue: number) => ["relay", "epic", repo, issue] as const,
  approvals: () => ["relay", "approvals"] as const,
  archive: () => ["relay", "archive"] as const,
  prs: () => ["relay", "prs"] as const,
  preview: (repo: string, issue: number) => ["relay", "resume-preview", repo, issue] as const,
  parallelPreview: (repo: string, issue: number, task: string) => ["relay", "parallel-preview", repo, issue, task] as const,
  providers: () => ["relay", "providers"] as const,
  models: (provider: string) => ["relay", "models", provider] as const,
  control: (agentId: string) => ["relay", "control", agentId] as const,
};
