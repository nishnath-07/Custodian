import test from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import os from "os";
import path from "path";
import {
  isValidEmail,
  resetEmailDeduplicationForTests,
  sendOwnerMatchEmail,
  type OutboxEmailEntry,
} from "./email";

test("isValidEmail validates real emails and rejects dummy IDs or header injection", () => {
  assert.equal(isValidEmail("owner@campus.edu"), true);
  assert.equal(isValidEmail("alex.morales+lost@sub.university.org"), true);
  assert.equal(isValidEmail("owner-alex-01"), false);
  assert.equal(isValidEmail("desk-id-42"), false);
  assert.equal(isValidEmail("bad@email\r\nBcc:evil@example.com"), false);
  assert.equal(isValidEmail(""), false);
});

test("sendOwnerMatchEmail skips invalid recipients silently without writing outbox", async () => {
  resetEmailDeduplicationForTests();
  const tmpOutbox = path.join(os.tmpdir(), `custodian-outbox-skip-${Date.now()}.json`);

  const res = await sendOwnerMatchEmail(
    {
      to: "not-an-email-id",
      category: "electronics",
      zoneId: "lib_north",
      matchId: "match-skip-1",
      timestamp: "2026-12-09T20:00:00.000Z",
    },
    { outboxPath: tmpOutbox }
  );

  assert.equal(res.sent, false);
  assert.equal(res.mode, "skipped");
  assert.equal(res.reason, "invalid_email");
  assert.equal(fs.existsSync(tmpOutbox), false);
});

test("sendOwnerMatchEmail logs privacy-safe dev fallback to outbox and deduplicates per matchId", async () => {
  resetEmailDeduplicationForTests();
  const tmpOutbox = path.join(os.tmpdir(), `custodian-outbox-ok-${Date.now()}.json`);

  const prevHost = process.env.SMTP_HOST;
  const prevAppUrl = process.env.NEXT_PUBLIC_APP_URL;
  delete process.env.SMTP_HOST;
  process.env.NEXT_PUBLIC_APP_URL = "https://custodian.example.edu";

  try {
    const first = await sendOwnerMatchEmail(
      {
        to: "student.owner@campus.edu",
        category: "electronics",
        zoneId: "lib_north",
        matchId: "match-dedup-42",
        timestamp: "2026-12-09T20:00:00.000Z",
      },
      { outboxPath: tmpOutbox }
    );

    assert.equal(first.sent, true);
    assert.equal(first.mode, "dev_fallback");
    assert.equal(
      first.verifyUrl,
      "https://custodian.example.edu/verify/match-dedup-42"
    );

    // Second invocation for same matchId must be deduplicated
    const second = await sendOwnerMatchEmail(
      {
        to: "student.owner@campus.edu",
        category: "electronics",
        zoneId: "lib_north",
        matchId: "match-dedup-42",
        timestamp: "2026-12-09T20:00:00.000Z",
      },
      { outboxPath: tmpOutbox }
    );
    assert.equal(second.sent, false);
    assert.equal(second.reason, "duplicate_match_id");

    const entries = JSON.parse(
      await fs.promises.readFile(tmpOutbox, "utf8")
    ) as OutboxEmailEntry[];
    assert.equal(entries.length, 1);
    assert.equal(entries[0].to, "student.owner@campus.edu");
    assert.equal(entries[0].matchId, "match-dedup-42");
    assert.ok(entries[0].text.includes("https://custodian.example.edu/verify/match-dedup-42"));
    assert.ok(entries[0].text.includes("lib_north"));
    assert.ok(!entries[0].text.includes("secret_attributes"));
  } finally {
    if (prevHost !== undefined) process.env.SMTP_HOST = prevHost;
    if (prevAppUrl !== undefined) process.env.NEXT_PUBLIC_APP_URL = prevAppUrl;
    else delete process.env.NEXT_PUBLIC_APP_URL;
    await fs.promises.unlink(tmpOutbox).catch(() => {});
  }
});
