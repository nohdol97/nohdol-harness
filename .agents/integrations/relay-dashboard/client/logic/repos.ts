import type { OverviewOutput } from "../../shared/contracts";

// The repositories the new-issue panel offers, with their project directory names (R59·R60·R80, R147).

export type RepoChoices = { choices: { repo: string; project: string | null }[]; fixed: string | null };

/** One fixed repository, or the choices in the overview's order; none when unread or empty. */
export function repoChoices(overview: OverviewOutput | undefined): RepoChoices {
  const choices = !overview || overview.repos.state === "unknown" ? [] : overview.repos.value.map(({ repo, project }) => ({ repo, project }));
  return { choices, fixed: choices.length === 1 ? choices[0].repo : null };
}
