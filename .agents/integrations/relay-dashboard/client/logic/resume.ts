import type { ResumePreviewOutput } from "../../shared/control-contracts";
import { NotImplementedError } from "../../shared/not-implemented";

// Resume modal view model (spec R14, C22).

export function resumeModalView(preview: ResumePreviewOutput): {
  providerChoices: string[];
  selected: { provider: string; model: string | null } | null;
  note: string;
} {
  throw new NotImplementedError("C22");
}
