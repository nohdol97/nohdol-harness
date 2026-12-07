import { useReducer } from "react";
import { View } from "react-native";
import { nextOpen, pickOption } from "./logic/dropdown";
import { Button, Muted, type Colors } from "./ui";

// 드롭다운 (spec R156, D185): the one control every repository, provider and model choice draws — a field name, a button
// showing the chosen value, and a list that opens right below it. Built from react-native and `ui.tsx` buttons only.

const PLACEHOLDER = "선택";
const NONE = "선택 안 됨";

export interface DropdownOption { id: string; label: string; /** The accessible name when it differs from the label (R60). */ name?: string }
export interface DropdownGroup { title: string; options: DropdownOption[] }

/** `value` null means nothing is chosen. `testID` names the control: `<testID>-select` is the button, `<testID>-option` each option. `startOpen` draws the list open first, as a test does. */
export function Dropdown({ field, testID, options, groups, value, onChange, colors, startOpen = false }: {
  field: string; testID: string; options?: DropdownOption[]; groups?: DropdownGroup[]; value: string | null; onChange(id: string): void; colors: Colors; startOpen?: boolean;
}) {
  const [open, send] = useReducer(nextOpen, startOpen);
  const shown = groups ? groups.filter((g) => g.options.length > 0) : [{ title: null, options: options ?? [] }];
  const chosen = shown.flatMap((g) => g.options).find((o) => o.id === value);
  const current = value === null ? null : (chosen?.label ?? value);
  return (
    <View style={{ gap: 4 }}>
      <Muted colors={colors}>{field}</Muted>
      <Button
        testID={`${testID}-select`} source label={`${current ?? PLACEHOLDER} ▾`} name={`${field}: ${current ?? NONE}`}
        onPress={() => send("toggle")} colors={colors}
      />
      {open ? shown.map((g, i) => (
        <View key={g.title ?? i} style={{ gap: 4 }}>
          {g.title === null ? null : <Muted colors={colors}>{g.title}</Muted>}
          {g.options.map((o) => (
            <Button key={o.id} testID={`${testID}-option`} source label={o.label} name={o.name} active={o.id === value} onPress={() => pickOption(o.id, onChange, send)} colors={colors} />
          ))}
        </View>
      )) : null}
    </View>
  );
}
