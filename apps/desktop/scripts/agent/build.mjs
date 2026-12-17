import { copyFile, mkdir, cp, rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
const directory = path.dirname(fileURLToPath(import.meta.url));
const destination = path.resolve(directory, "../../dist/agents");
await rm(destination, { recursive: true, force: true });
await mkdir(path.join(destination, "pi"), { recursive: true });
await mkdir(path.join(destination, "shared"), { recursive: true });
await mkdir(path.join(destination, "dsh"), { recursive: true });
await copyFile(path.join(directory, "pi/local-login-source.mjs"), path.join(destination, "pi/local-login-source.mjs"));
await copyFile(path.join(directory, "pi/subscriptions.mjs"), path.join(destination, "pi/subscriptions.mjs"));
await copyFile(path.join(directory, "pi/native-routing.mjs"), path.join(destination, "pi/native-routing.mjs"));
await copyFile(path.join(directory, "pi/worker.mjs"), path.join(destination, "pi/worker.mjs"));
await copyFile(path.join(directory, "shared/studio-skills.mjs"), path.join(destination, "shared/studio-skills.mjs"));
await copyFile(path.join(directory, "dsh/runtime.mjs"), path.join(destination, "dsh/runtime.mjs"));
await cp(path.resolve(directory, '../../../../.agents/skills/studio-modeling'), path.resolve(directory, '../../dist/skills/studio-modeling'), { recursive: true });

await cp(path.join(directory, 'codex'), path.join(destination, 'codex'), {recursive:true, filter:source=>!source.endsWith('.test.mjs')});
await copyFile(path.join(directory,'../pinned-provider-fetch.mjs'),path.resolve(destination,'../pinned-provider-fetch.mjs'));
