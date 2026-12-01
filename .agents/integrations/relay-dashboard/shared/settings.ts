import { defineSettings } from "@getpaseo/plugin";
import { z } from "zod";

// Plugin settings (spec R3, R77): three keys. The repository list and its trusted logins are REGISTRY.md's 「관제 저장소」
// section (R74); a settings file's leftover repositories/trustedLogins are stripped, not an error (D112). The schema
// only fixes value types; the server checks each key itself so one wrong key blanks only its own area (C17).
export const relaySettings = defineSettings({
  id: "relay",
  scope: "host",
  version: 1,
  schema: z.object({
    harnessRoot: z.string().optional(),
    paseoCli: z.string().optional(),
    // R127: absent or true = auto-parallel on; only false turns it off.
    autoParallel: z.boolean().optional(),
  }),
});
