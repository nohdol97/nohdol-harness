import type { PluginClientContext } from "@getpaseo/plugin/client";
import { registerRelayClient } from "./client/logic/register";
import { Screen } from "./client/screen";
import { SidebarItem } from "./client/sidebar";

export default (client: PluginClientContext) => registerRelayClient(client, { Screen, SidebarItem });
