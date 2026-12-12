import { expect, test } from "bun:test";
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";

test("combined unpacked model and dictionary assets fit in 150 MB", () => {
  // Count the whole data directory, including small source files and metadata.
  const data = join(import.meta.dir, "../../src/data");
  const bytes = readdirSync(data, { recursive: true, encoding: "utf8" }).reduce((sum, path) => {
    const file = statSync(join(data, path));
    return sum + (file.isFile() ? file.size : 0);
  }, 0);
  expect(bytes).toBeLessThanOrEqual(150_000_000);
});
