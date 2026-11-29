import { test } from "node:test";
import assert from "node:assert/strict";
import { Db } from "../src/db/db.ts";
import { OperatorAdmissions, type AdmissionStandards } from "../src/operator-admissions.ts";
import type { LlmFn } from "../src/agent/planner.ts";
import { Coordinator } from "../src/coordinator.ts";
import { loadConfig } from "../src/config.ts";
import { jsOracle } from "../src/oracle.ts";

const standards: AdmissionStandards = {
  minVerifiedTasks: 2,
  minCorrectEvents: 2,
  minReputation: 0.7,
  minTenureDays: 1,
  maxFailures: 0,
  walletRequired: true,
};

function seeded(eligible: boolean): Db {
  const db = new Db();
  const now = Date.now();
  db.insert("workers", {
    id: "w_owned", user_agent: "test", device_class: "node", first_seen: now - 2 * 86_400_000,
    last_seen: now, alpha: eligible ? 8 : 0, beta: 0, speed_ema: 1, wallet: eligible ? "11111111111111111111111111111111" : null,
    clerk_user_id: "user_test",
  });
  if (eligible) {
    for (let id = 1; id <= 2; id++) {
      db.insert("replicas", { id, task_id: `job/t${id}`, worker_id: "w_owned", is_spotcheck: 0, state: "RETURNED_OK", paid: 1 });
      db.insert("rep_events", { id, worker_id: "w_owned", replica_id: id, kind: "match", alpha_after: id, beta_after: 0, t: now });
    }
  }
  return db;
}

test("operator admission standards are deterministic and block an ineligible worker", async () => {
  const db = seeded(false);
  let llmCalled = false;
  const admissions = new OperatorAdmissions(db, async () => { llmCalled = true; return "{}"; }, standards);
  const profile = admissions.profile("user_test");
  assert.equal(profile.eligible, false);
  assert.equal(profile.criteria.find((item) => item.key === "verifiedTasks")?.passed, false);
  const reviewed = await admissions.apply("user_test", null, "I want to operate jobs responsibly and follow every security control.", "Test");
  assert.equal(reviewed.application?.status, "not_eligible");
  assert.equal(llmCalled, false, "LLM cannot override hard standards");
  db.close();
});

test("eligible worker reaches bounded LLM review and waits for Supabase activation without a service key", async () => {
  const db = seeded(true);
  const llm: LlmFn = async (system, user) => {
    assert.match(system, /Objective standards have already passed/);
    assert.match(user, /verifiedTasks/);
    return JSON.stringify({ approve: true, confidence: 0.93, reason: "Strong verified history and a security-aware motivation.", strengths: ["reliable"], risks: [] });
  };
  const admissions = new OperatorAdmissions(db, llm, standards, async () => false);
  assert.equal(admissions.profile("user_test").eligible, true);
  const reviewed = await admissions.apply("user_test", null, "I will monitor budgets, verification health and incident response carefully.", "Test");
  assert.equal(reviewed.application?.status, "qualified_pending_activation");
  assert.equal(reviewed.application?.review?.approve, true);
  db.close();
});

test("an existing unowned worker history cannot be claimed by a signed-in account", () => {
  const db = new Db();
  const coord = new Coordinator(loadConfig(), db, { oracle: jsOracle });
  const conn = { send() {}, close() {} };
  const legacy = coord.workerConnected(conn, { workerId: "w_public", deviceClass: "node" });
  coord.workerDisconnected(legacy, "test");
  const owned = coord.workerConnected(conn, { workerId: "w_public", deviceClass: "node" }, "user_owner");
  assert.notEqual(owned, legacy);
  assert.equal(db.all("SELECT clerk_user_id FROM workers WHERE id = ?", legacy)[0].clerk_user_id, null);
  assert.equal(db.all("SELECT clerk_user_id FROM workers WHERE id = ?", owned)[0].clerk_user_id, "user_owner");
  db.close();
});

test("the same authenticated worker replaces a stale live socket without losing its identity", () => {
  const db = new Db();
  const coord = new Coordinator(loadConfig(), db, { oracle: jsOracle });
  let oldClosed = false;
  const oldConn = { send() {}, close() { oldClosed = true; } };
  const newConn = { send() {}, close() {} };
  const first = coord.workerConnected(oldConn, { workerId: "w_reconnect", deviceClass: "node" }, "user_owner");
  const second = coord.workerConnected(newConn, { workerId: first, deviceClass: "node" }, "user_owner");
  assert.equal(second, first);
  assert.equal(oldClosed, true);
  // Eski WebSocket'in gecikmiş close olayı yeni bağlantıyı silemez.
  coord.workerDisconnected(first, "stale close", oldConn);
  assert.equal(coord.listWorkers().some((worker) => worker.id === first), true);
  db.close();
});

