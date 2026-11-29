import type { PluginClientContext } from "@getpaseo/plugin/client";
import { AppState } from "react-native";
import { registerRelayClient } from "./client/logic/register";
import { queryClient } from "./client/query";
import { Screen } from "./client/screen";
import { SidebarItem } from "./client/sidebar";

export default (client: PluginClientContext) => registerRelayClient(client, { Screen, SidebarItem }, { queryClient, appState: AppState });
