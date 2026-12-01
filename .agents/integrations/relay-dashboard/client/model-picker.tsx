import { useRpc } from "@getpaseo/plugin/client";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { View } from "react-native";
import { providerModelsRpc } from "../shared/control-contracts";
import { keys } from "./logic/keys";
import { DEFAULT_MODEL, MODELS_LOADING, MODELS_UNKNOWN } from "./logic/models";
import { Button, Muted, Warn, type Colors } from "./ui";

// 모델 드롭다운 (spec R124): the selected provider's models; 「제공자 기본값」 (value "") is always the first option.

/** `value` is the chosen model id ("" for the provider default). `startOpen` draws the list open first, as `initial` does for a test. */
export function ModelPicker({ provider, value, onChange, colors, startOpen = false }: {
  provider: string | null; value: string; onChange(id: string): void; colors: Colors; startOpen?: boolean;
}) {
  const rpc = useRpc(providerModelsRpc);
  const list = useQuery({ queryKey: keys.models(provider ?? ""), queryFn: () => rpc({ provider: provider ?? "" }), enabled: provider !== null, refetchInterval: false });
  const [open, setOpen] = useState(startOpen);
  const models = list.data?.known ? list.data.models : [];
  const options = [{ id: "", label: DEFAULT_MODEL }, ...models];
  const current = options.find((o) => o.id === value)?.label ?? value;
  const failed = list.isError || (list.data !== undefined && !list.data.known);
  return (
    <View style={{ gap: 4 }}>
      <Muted colors={colors}>모델</Muted>
      <Button testID="model-select" source label={`${current} ▾`} name={`모델: ${current}`} onPress={() => setOpen(!open)} colors={colors} />
      {open ? (
        <View style={{ gap: 4 }}>
          {options.map((o) => (
            <Button key={o.id} testID="model-option" source label={o.label} active={o.id === value} onPress={() => {
              onChange(o.id);
              setOpen(false);
            }} colors={colors} />
          ))}
        </View>
      ) : null}
      {provider !== null && list.isPending ? <Muted colors={colors}>{MODELS_LOADING}</Muted> : null}
      {failed ? <Warn colors={colors}>{MODELS_UNKNOWN}</Warn> : null}
    </View>
  );
}
