import type { PluginServerContext } from "@getpaseo/plugin/server";
import { approvalsRpc, archiveListRpc, archiveSetRpc, epicRpc, overviewRpc } from "../shared/contracts";
import {
  answerRpc, approveRpc, cancelPauseRpc, closeRecordRpc, messageRpc, parallelPreviewRpc, parallelRpc, pauseAfterTaskRpc,
  issueCreateRpc, providerModelsRpc, providersRpc, recheckRpc, registerPreviewRpc, registerRpc, rejectRpc, resumePreviewRpc, resumeRpc, stopNowRpc,
} from "../shared/control-contracts";
import type { Archive } from "./archive";
import type { Control } from "./control";
import type { createService } from "./service";

// RPC registration (spec R2, R21, R47, R50, R87): the three read RPCs, the eighteen control RPCs and the two archive RPCs.
// The control service and the archive parse every input again with the same contract, so a handler is only a pass-through.

export function registerHandlers(
  server: Pick<PluginServerContext, "handle">,
  { service, control, archive }: { service: ReturnType<typeof createService>; control: Control; archive: Archive },
): void {
  server.handle(overviewRpc, (input) => service.overview(input));
  server.handle(epicRpc, (input) => service.epic(input));
  server.handle(approvalsRpc, () => service.approvals());
  server.handle(resumePreviewRpc, (input) => control.resumePreview(input));
  server.handle(resumeRpc, (input) => control.resume(input));
  server.handle(messageRpc, (input) => control.message(input));
  server.handle(stopNowRpc, (input) => control.stopNow(input));
  server.handle(pauseAfterTaskRpc, (input) => control.pauseAfterTask(input));
  server.handle(cancelPauseRpc, (input) => control.cancelPause(input));
  server.handle(approveRpc, (input) => control.approve(input));
  server.handle(rejectRpc, (input) => control.reject(input));
  server.handle(answerRpc, (input) => control.answer(input));
  server.handle(recheckRpc, (input) => control.recheck(input));
  server.handle(closeRecordRpc, (input) => control.closeRecord(input));
  server.handle(parallelPreviewRpc, (input) => control.parallelPreview(input));
  server.handle(parallelRpc, (input) => control.parallel(input));
  server.handle(registerPreviewRpc, (input) => control.registerPreview(input));
  server.handle(registerRpc, (input) => control.register(input));
  server.handle(providerModelsRpc, (input) => control.providerModels(input));
  server.handle(providersRpc, (input) => control.providers(input));
  server.handle(issueCreateRpc, (input) => control.issueCreate(input));
  server.handle(archiveListRpc, () => archive.list());
  server.handle(archiveSetRpc, (input) => archive.set(input));
}
