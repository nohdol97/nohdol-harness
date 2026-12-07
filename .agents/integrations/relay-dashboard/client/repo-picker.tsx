import type { RepoChoices } from "./logic/repos";
import { Dropdown } from "./dropdown";
import { Data, type Colors } from "./ui";

// The repository choice the new-issue panel draws (R60·R80, R147, R156): one fixed repository as text, else a dropdown in two groups.

export function RepoPicker({ repos, picked, onPick, colors, startOpen }: {
  repos: RepoChoices; picked: string | null; onPick(repo: string): void; colors: Colors; startOpen?: boolean;
}) {
  if (repos.fixed) return <Data colors={colors}>{repos.fixed}</Data>;
  // R60·R80: section repositories by owner/name, then project repositories by directory name; an empty group is not drawn.
  const group = (title: string, mine: RepoChoices["choices"]) => ({ title, options: mine.map(({ repo, project }) => ({ id: repo, label: project ?? repo, name: repo })) });
  return (
    <Dropdown
      field="저장소" testID="repo" value={picked} onChange={onPick} colors={colors} startOpen={startOpen}
      groups={[group("관제 저장소", repos.choices.filter((c) => c.project === null)), group("프로젝트", repos.choices.filter((c) => c.project !== null))]}
    />
  );
}
