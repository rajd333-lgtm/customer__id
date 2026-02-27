const express = require("express");
const initSqlJs = require("sql.js");
const path = require("path");
const fs = require("fs");

const app = express();
app.use(express.json());

// CORS
app.use((req, res, next) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  next();
});

// ── Database ──────────────────────────────────────────────────────────────────
let db;
const DB_PATH = process.env.DB_PATH || path.join(__dirname, "contacts.db");

async function getDb() {
  if (db) return db;
  const SQL = await initSqlJs();
  if (fs.existsSync(DB_PATH)) {
    db = new SQL.Database(fs.readFileSync(DB_PATH));
  } else {
    db = new SQL.Database();
  }
  db.run(`
    CREATE TABLE IF NOT EXISTS Contact (
      id             INTEGER PRIMARY KEY AUTOINCREMENT,
      phoneNumber    TEXT,
      email          TEXT,
      linkedId       INTEGER,
      linkPrecedence TEXT NOT NULL CHECK(linkPrecedence IN ('primary','secondary')),
      createdAt      TEXT NOT NULL DEFAULT (datetime('now')),
      updatedAt      TEXT NOT NULL DEFAULT (datetime('now')),
      deletedAt      TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_email  ON Contact(email);
    CREATE INDEX IF NOT EXISTS idx_phone  ON Contact(phoneNumber);
    CREATE INDEX IF NOT EXISTS idx_linked ON Contact(linkedId);
  `);
  persist();
  return db;
}

function persist() {
  try {
    if (!db) return;
    fs.writeFileSync(DB_PATH, Buffer.from(db.export()));
  } catch (e) {
    console.warn("DB persist skipped:", e.message);
  }
}

// ── DB helpers ────────────────────────────────────────────────────────────────
function query(sql, params = {}) {
  const stmt = db.prepare(sql);
  stmt.bind(params);
  const rows = [];
  while (stmt.step()) rows.push(stmt.getAsObject());
  stmt.free();
  return rows;
}

function run(sql, params = {}) {
  const stmt = db.prepare(sql);
  stmt.run(params);
  stmt.free();
  persist();
}

function findMatching(email, phone) {
  if (email && phone)
    return query(
      `SELECT * FROM Contact WHERE deletedAt IS NULL AND (email=$e OR phoneNumber=$p)`,
      { $e: email, $p: phone }
    );
  if (email)
    return query(`SELECT * FROM Contact WHERE deletedAt IS NULL AND email=$e`, { $e: email });
  return query(`SELECT * FROM Contact WHERE deletedAt IS NULL AND phoneNumber=$p`, { $p: phone });
}

function findById(id) {
  return query(`SELECT * FROM Contact WHERE id=$id`, { $id: id })[0] || null;
}

function findSecondaries(primaryId) {
  return query(
    `SELECT * FROM Contact WHERE linkedId=$pid AND deletedAt IS NULL ORDER BY createdAt ASC`,
    { $pid: primaryId }
  );
}

function insertContact(email, phone, linkedId, linkPrecedence) {
  run(
    `INSERT INTO Contact (email,phoneNumber,linkedId,linkPrecedence,createdAt,updatedAt)
     VALUES ($e,$p,$lid,$prec,datetime('now'),datetime('now'))`,
    { $e: email, $p: phone, $lid: linkedId, $prec: linkPrecedence }
  );
  return query(`SELECT last_insert_rowid() as id`)[0].id;
}

function demote(id, newPrimaryId) {
  run(
    `UPDATE Contact SET linkPrecedence='secondary',linkedId=$pid,updatedAt=datetime('now') WHERE id=$id`,
    { $pid: newPrimaryId, $id: id }
  );
}

function relink(oldPrimaryId, newPrimaryId) {
  run(
    `UPDATE Contact SET linkedId=$pid,updatedAt=datetime('now') WHERE linkedId=$old AND deletedAt IS NULL`,
    { $pid: newPrimaryId, $old: oldPrimaryId }
  );
}

// ── Reconciliation ────────────────────────────────────────────────────────────
function identify(email, phone) {
  const matched = findMatching(email, phone);

  // Case A: no match
  if (matched.length === 0) {
    const id = insertContact(email, phone, null, "primary");
    return buildResponse(findById(id));
  }

  // Resolve to root primaries
  const primaryMap = new Map();
  for (const c of matched) {
    let root = c.linkPrecedence === "primary" ? c : findById(c.linkedId);
    while (root && root.linkPrecedence === "secondary") root = findById(root.linkedId);
    if (root) primaryMap.set(root.id, root);
  }

  const primaries = [...primaryMap.values()];

  // Case B: single cluster
  if (primaries.length === 1) {
    const primary = primaries[0];
    const cluster = [primary, ...findSecondaries(primary.id)];
    const exists = cluster.some(
      (c) => (email ? c.email === email : true) && (phone ? c.phoneNumber === phone : true)
    );
    if (!exists) insertContact(email, phone, primary.id, "secondary");
    return buildResponse(primary);
  }

  // Case C: merge
  primaries.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id - b.id);
  const [truePrimary, ...losers] = primaries;
  for (const loser of losers) {
    relink(loser.id, truePrimary.id);
    demote(loser.id, truePrimary.id);
  }

  const cluster = [truePrimary, ...findSecondaries(truePrimary.id)];
  const exists = cluster.some(
    (c) => (email ? c.email === email : true) && (phone ? c.phoneNumber === phone : true)
  );
  if (!exists) insertContact(email, phone, truePrimary.id, "secondary");
  return buildResponse(truePrimary);
}

function buildResponse(primary) {
  const secondaries = findSecondaries(primary.id);
  const emails = [], phones = [], secIds = [];
  const seenE = new Set(), seenP = new Set();

  const addE = (e) => { if (e && !seenE.has(e)) { seenE.add(e); emails.push(e); } };
  const addP = (p) => { if (p && !seenP.has(p)) { seenP.add(p); phones.push(p); } };

  addE(primary.email); addP(primary.phoneNumber);
  for (const s of secondaries) { addE(s.email); addP(s.phoneNumber); secIds.push(s.id); }

  return { primaryContatctId: primary.id, emails, phoneNumbers: phones, secondaryContactIds: secIds };
}

// ── Routes ────────────────────────────────────────────────────────────────────
app.post("/identify", async (req, res) => {
  const { email, phoneNumber } = req.body;

  const normEmail = typeof email === "string" && email.trim() ? email.trim() : null;
  const normPhone =
    typeof phoneNumber === "string" && phoneNumber.trim() ? phoneNumber.trim() :
    typeof phoneNumber === "number" && !isNaN(phoneNumber) ? String(phoneNumber) : null;

  if (!normEmail && !normPhone)
    return res.status(400).json({ error: "email or phoneNumber required" });

  try {
    await getDb();
    const contact = identify(normEmail, normPhone);
    res.status(200).json({ contact });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Internal server error" });
  }
});

app.get("/health", (req, res) => res.json({ status: "ok" }));
app.get("/", (req, res) => res.json({ service: "Bitespeed Identity Reconciliation", endpoint: "POST /identify" }));

// ── Start ─────────────────────────────────────────────────────────────────────
const PORT = parseInt(process.env.PORT || "3000");
app.listen(PORT, "0.0.0.0", () => {
  console.log(`✅ Server running on port ${PORT}`);
  console.log(`   POST http://0.0.0.0:${PORT}/identify`);
});



