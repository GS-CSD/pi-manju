import { Session } from "node:inspector/promises";
import { rm } from "node:fs/promises";

// Only call after all test stores have closed, on a private mkdtemp directory.
export async function removeTestDatabase(directory:string) {
  if (process.platform === "win32") {
    // libSQL detaches transaction connections; Windows locks their files until finalization.
    const session = new Session();
    session.connect();
    try { await session.post("HeapProfiler.collectGarbage"); }
    finally { session.disconnect(); }
  }
  await rm(directory, { recursive: true, force: true, maxRetries: 5 });
}
