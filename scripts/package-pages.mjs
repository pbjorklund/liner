import { cp, mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

// Keep local file previews untouched. Only the Pages artifact gets cache keys.
export async function packagePages(directory, revision) {
  if (!/^[a-f0-9]{40}$/.test(revision))
    throw new Error("Expected a commit SHA");
  await mkdir(directory);
  await cp("site", directory, { recursive: true });
  for (const name of ["index.html", "android.html"]) {
    const path = join(directory, name);
    const html = await readFile(path, "utf8");
    const versioned = html.replace(
      /((?:src|href)="[\w./-]+\.(?:js|css|html))(#[\w-]+)?"/g,
      "$1?v=" + revision + '$2"',
    );
    await writeFile(path, versioned);
  }
}

if (import.meta.main)
  await packagePages(process.argv[2], process.env.GITHUB_SHA);
