import { MutationService } from "../../src/domain/mutation-service";
import { openTrekoonDatabase } from "../../src/storage/database";

/** Seed records that predate the reviewed CLI workflow, including canonical events. */
export function withLegacyMutations<T>(cwd: string, seed: (mutations: MutationService) => T): T {
  const storage = openTrekoonDatabase(cwd);
  try {
    return seed(new MutationService(storage.db, cwd));
  } finally {
    storage.close();
  }
}
