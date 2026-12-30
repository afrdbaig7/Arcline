import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

// Extract only after matching the SHA-256 digest pinned in this project.
export async function downloadArchive(url, digest, destination) {
  console.error("Downloading " + url);
  const response = await fetch(url);
  if (!response.ok)
    throw new Error("Download failed (HTTP " + response.status + ")");
  const bytes = Buffer.from(await response.arrayBuffer());
  if (createHash("sha256").update(bytes).digest("hex") !== digest) {
    throw new Error("Unexpected archive checksum for " + url);
  }
  mkdirSync(destination, { recursive: true });
  const tmp = mkdtempSync(join(destination, "install-"));
  try {
    const archive = join(tmp, url.split("/").at(-1));
    writeFileSync(archive, bytes);
    const result = spawnSync("tar", ["-xf", archive, "-C", destination], {
      stdio: "inherit",
      windowsHide: true,
    });
    if (result.error) throw result.error;
    if (result.status !== 0) throw new Error("Archive extraction failed");
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}
