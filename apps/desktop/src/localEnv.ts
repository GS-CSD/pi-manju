import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

export type EnvTarget = Record<string, string | undefined>;

export function parseEnvFileContent(content: string): Record<string, string> {
  const result: Record<string, string> = {};

  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) {
      continue;
    }

    const normalizedLine = line.startsWith("export ") ? line.slice("export ".length).trim() : line;
    const equalsIndex = normalizedLine.indexOf("=");
    if (equalsIndex <= 0) {
      continue;
    }

    const key = normalizedLine.slice(0, equalsIndex).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) {
      continue;
    }

    let value = normalizedLine.slice(equalsIndex + 1).trim();
    if (
      (value.startsWith("\"") && value.endsWith("\"")) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }

    result[key] = value.replace(/\\n/g, "\n");
  }

  return result;
}

export function loadLocalEnvFiles(
  root: string,
  target: EnvTarget = process.env,
  fileNames: string[] = ["config/.env.local", "config/.env", ".env.local", ".env"]
): Record<string, string> {
  const loaded: Record<string, string> = {};

  for (const fileName of fileNames) {
    const filePath = path.resolve(root, fileName);
    if (!existsSync(filePath)) {
      continue;
    }

    const parsed = parseEnvFileContent(readFileSync(filePath, "utf8"));
    for (const [key, value] of Object.entries(parsed)) {
      if (typeof target[key] === "string" && target[key]?.length) {
        continue;
      }

      target[key] = value;
      loaded[key] = value;
    }
  }

  return loaded;
}
