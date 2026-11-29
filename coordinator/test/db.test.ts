import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Db } from "../src/db/db.ts";

test("database startup creates a missing DB_PATH parent directory", () => {
  const root = mkdtempSync(join(tmpdir(), "hermitops-db-"));
  const path = join(root, "mounted", "nested", "coordinator.db");
  try {
    const db = new Db(path);
    db.close();
    assert.equal(existsSync(path), true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

