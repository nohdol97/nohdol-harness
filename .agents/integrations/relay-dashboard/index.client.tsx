import type { PluginClientContext } from "@getpaseo/plugin/client";
import { AppState } from "react-native";
import { registerRelayClient } from "./client/logic/register";
import { queryClient } from "./client/query";
import { Screen } from "./client/screen";
import { SidebarItem } from "./client/sidebar";
import { SidebarView } from "./client/sidebar-view";

export default (client: PluginClientContext) => registerRelayClient(client, { Screen, SidebarItem, SidebarView }, { queryClient, appState: AppState });
