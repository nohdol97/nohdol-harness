import { View } from "react-native";
import type { RegisterRepos } from "./logic/issue-register";
import { Button, Data, Muted, Row, type Colors } from "./ui";

// The repository choice both the register and the new-issue panel draw (R60·R80, R147): one fixed repository as text, else chips in two groups.

export function RepoPicker({ repos, picked, onPick, testID, compact, colors }: {
  repos: RegisterRepos; picked: string | null; onPick(repo: string): void; testID: string; compact: boolean; colors: Colors;
}) {
  if (repos.fixed) return <Data colors={colors}>{repos.fixed}</Data>;
  // R60·R80: section repositories by owner/name, then project repositories by directory name; an empty group is not drawn.
  return (
    <>
      {[{ name: "관제 저장소", group: repos.choices.filter((c) => c.project === null) }, { name: "프로젝트", group: repos.choices.filter((c) => c.project !== null) }]
        .filter(({ group }) => group.length > 0)
        .map(({ name, group }) => (
          <View key={name} style={{ gap: 4 }}>
            <Muted colors={colors}>{name}</Muted>
            <Row compact={compact}>
              {group.map(({ repo: r, project }) => (
                <Button key={r} testID={testID} label={project ?? r} name={r} active={picked === r} onPress={() => onPick(r)} colors={colors} />
              ))}
            </Row>
          </View>
        ))}
    </>
  );
}
