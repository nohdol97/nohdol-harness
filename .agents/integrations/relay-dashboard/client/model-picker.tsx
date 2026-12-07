import { useRpc } from "@getpaseo/plugin/client";
import { useQuery } from "@tanstack/react-query";
import { View } from "react-native";
import { providerModelsRpc } from "../shared/control-contracts";
import { Dropdown } from "./dropdown";
import { keys } from "./logic/keys";
import { DEFAULT_MODEL, MODELS_LOADING, MODELS_UNKNOWN } from "./logic/models";
import { Muted, Warn, type Colors } from "./ui";

// 모델 드롭다운 (spec R124, R156): the selected provider's models; 「제공자 기본값」 (value "") is always the first option.

/** `value` is the chosen model id ("" for the provider default). `startOpen` draws the list open first, as `initial` does for a test. */
export function ModelPicker({ provider, value, onChange, colors, startOpen = false }: {
  provider: string | null; value: string; onChange(id: string): void; colors: Colors; startOpen?: boolean;
}) {
  const rpc = useRpc(providerModelsRpc);
  const list = useQuery({ queryKey: keys.models(provider ?? ""), queryFn: () => rpc({ provider: provider ?? "" }), enabled: provider !== null, refetchInterval: false });
  const models = list.data?.known ? list.data.models : [];
  const failed = list.isError || (list.data !== undefined && !list.data.known);
  return (
    <View style={{ gap: 4 }}>
      <Dropdown field="모델" testID="model" options={[{ id: "", label: DEFAULT_MODEL }, ...models]} value={value} onChange={onChange} colors={colors} startOpen={startOpen} />
      {provider !== null && list.isPending ? <Muted colors={colors}>{MODELS_LOADING}</Muted> : null}
      {failed ? <Warn colors={colors}>{MODELS_UNKNOWN}</Warn> : null}
    </View>
  );
}
