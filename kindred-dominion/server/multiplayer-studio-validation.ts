import type {Workspace} from "../src/content/types";
import {MultiplayerLaboratorySession} from "../src/sandbox/multiplayer-laboratory";
import {verifyMultiplayerSimulationReport} from "../src/simulation/multiplayer";

/** Exact saved snapshots stay independent of today's live collection/admission policy. */
export async function verifyMultiplayerWorkspace(workspace:Workspace){
  for(const scenario of workspace.multiplayerScenarios??[]){
    // Representative deck eligibility was captured in the scenario's published
    // membership context. Missing collection context is never fabricated.
    await MultiplayerLaboratorySession.create(scenario);
  }
  for(const report of workspace.multiplayerReports??[])await verifyMultiplayerSimulationReport(report);
  return {multiplayerScenarios:(workspace.multiplayerScenarios??[]).length};
}
