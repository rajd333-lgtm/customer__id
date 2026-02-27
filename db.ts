import initSqlJs, { Database } from "sql.js";
import path from "path";
import fs from "fs";

const DB_PATH = process.env.DB_PATH || path.join(__dirname, "..", "contacts.db");

let db: Database;

export async function getDb(): Promise<Database> {
  if (db) return db;

  const SQL = await initSqlJs();

  if (fs.existsSync(DB_PATH)) {
    const fileBuffer = fs.readFileSync(DB_PATH);
    db = new SQL.Database(fileBuffer);
  } else {
    db = new SQL.Database();
  }

  initSchema();
  return db;
}

export function persist(): void {
  if (!db) return;
  const data = db.export();
  const buffer = Buffer.from(data);
  fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
  fs.writeFileSync(DB_PATH, buffer);
}

function initSchema(): void {
  db.run(`
    CREATE TABLE IF NOT EXISTS Contact (
      id             INTEGER  PRIMARY KEY AUTOINCREMENT,
      phoneNumber    TEXT,
      email          TEXT,
      linkedId       INTEGER,
      linkPrecedence TEXT     NOT NULL CHECK(linkPrecedence IN ('primary','secondary')),
      createdAt      TEXT     NOT NULL DEFAULT (datetime('now')),
      updatedAt      TEXT     NOT NULL DEFAULT (datetime('now')),
      deletedAt      TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_contact_email    ON Contact(email);
    CREATE INDEX IF NOT EXISTS idx_contact_phone    ON Contact(phoneNumber);
    CREATE INDEX IF NOT EXISTS idx_contact_linkedId ON Contact(linkedId);
  `);
  persist();
}
