import { resolve } from "node:path";

import type { Database } from "bun:sqlite";

import { replyToConversation, type ConversationActor, type ConversationMessage } from "../domain/conversation";
import { DomainError } from "../domain/types";
import { pilotInboxActor, readRole, type PilotRole } from "../pilot/role";
import { requireActor } from "../pilot/state";
import { loadPilot } from "../pilot/workflow";
import { writeTransaction } from "../storage/database";
import type { ParsedArgs } from "./arg-parser";

export function replyFromCheckIn(db: Database, cwd: string, parsed: ParsedArgs): ConversationMessage {
  const [, epicId] = parsed.positional;
  const ref = parsed.options.get("ref");
  const text = parsed.options.get("text");
  const requestId = parsed.options.get("request-id");
  const owner = parsed.options.get("owner")?.trim();
  const lead = parsed.flags.has("lead");
  if (parsed.positional.length !== 2 || !epicId || !ref?.trim() || !text?.trim() || !requestId?.trim() ||
      parsed.options.has("lead") || [...parsed.missingOptionValues].some(key => key !== "lead") ||
      new Set(parsed.providedOptions).size !== parsed.providedOptions.length) {
    throw new DomainError({ code: "invalid_input", message: "Use epic reply <epic-id> --ref <question-id> --text <reply> --request-id <stable-id>, with each option once." });
  }

  const rolePath = process.env.TREKOON_ROLE_FILE;
  let role: PilotRole | null;
  try {
    role = readRole(rolePath ? resolve(cwd, rolePath) : undefined);
  } catch {
    throw new DomainError({ code: "permission_denied", message: "Use a private role file issued for this assignment." });
  }
  return writeTransaction(db, () => {
    const pilot = loadPilot(db, epicId);
    let actor: ConversationActor | null;
    if (pilot) {
      if (lead || parsed.options.has("owner")) {
        throw new DomainError({ code: "invalid_input", message: "Pilot replies use the identity in TREKOON_ROLE_FILE. Omit --lead and --owner." });
      }
      actor = pilotInboxActor(requireActor(epicId, role, pilot.row.lead_hash, pilot.row.lead_name, pilot.state));
      if (!actor) throw new DomainError({ code: "permission_denied", message: "Only the addressed lead or owner may reply." });
    } else {
      if (role) throw new DomainError({ code: "permission_denied", message: "Use your pilot role only within its epic." });
      if (owner && !lead) actor = { kind: "owner", name: owner };
      else if (lead && !parsed.options.has("owner")) actor = { kind: "lead", name: "lead" };
      else {
        throw new DomainError({ code: "invalid_input", message: "Choose --lead or supply your name with --owner <name>." });
      }
    }
    return replyToConversation(db, cwd, { epicId, replyTo: ref, text, requestId }, actor);
  });
}
