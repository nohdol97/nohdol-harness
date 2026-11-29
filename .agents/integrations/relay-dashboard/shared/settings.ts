import { defineSettings } from "@getpaseo/plugin";
import { z } from "zod";

// Plugin settings (spec R3). The schema only fixes value types; the server checks each key itself so
// one wrong key blanks only its own area (C17).
export const relaySettings = defineSettings({
  id: "relay",
  scope: "host",
  version: 1,
  schema: z.object({
    harnessRoot: z.string().optional(),
    repositories: z.array(z.string()).optional(),
    trustedLogins: z.record(z.string(), z.array(z.string())).optional(),
    paseoCli: z.string().optional(),
  }),
});
