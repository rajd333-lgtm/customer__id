import { Database } from "sql.js";
import { persist } from "./db";
import { Contact, ConsolidatedContact } from "./types";

// ─── Helpers ──────────────────────────────────────────────────────────────────

function query<T>(db: Database, sql: string, params: Record<string, any> = {}): T[] {
  const stmt = db.prepare(sql);
  stmt.bind(params);
  const rows: T[] = [];
  while (stmt.step()) {
    rows.push(stmt.getAsObject() as T);
  }
  stmt.free();
  return rows;
}

function run(db: Database, sql: string, params: Record<string, any> = {}): void {
  const stmt = db.prepare(sql);
  stmt.run(params);
  stmt.free();
  persist();
}

function findMatchingContacts(db: Database, email: string | null, phone: string | null): Contact[] {
  if (!email && !phone) return [];

  if (email && phone) {
    return query<Contact>(db,
      `SELECT * FROM Contact WHERE deletedAt IS NULL AND (email = $email OR phoneNumber = $phone)`,
      { $email: email, $phone: phone }
    );
  }
  if (email) {
    return query<Contact>(db,
      `SELECT * FROM Contact WHERE deletedAt IS NULL AND email = $email`,
      { $email: email }
    );
  }
  return query<Contact>(db,
    `SELECT * FROM Contact WHERE deletedAt IS NULL AND phoneNumber = $phone`,
    { $phone: phone }
  );
}

function findById(db: Database, id: number): Contact | null {
  const rows = query<Contact>(db, `SELECT * FROM Contact WHERE id = $id`, { $id: id });
  return rows[0] || null;
}

function findSecondaries(db: Database, primaryId: number): Contact[] {
  return query<Contact>(db,
    `SELECT * FROM Contact WHERE linkedId = $primaryId AND deletedAt IS NULL ORDER BY createdAt ASC`,
    { $primaryId: primaryId }
  );
}

function insertContact(
  db: Database,
  email: string | null,
  phone: string | null,
  linkedId: number | null,
  linkPrecedence: "primary" | "secondary"
): number {
  run(db,
    `INSERT INTO Contact (email, phoneNumber, linkedId, linkPrecedence, createdAt, updatedAt)
     VALUES ($email, $phone, $linkedId, $prec, datetime('now'), datetime('now'))`,
    { $email: email, $phone: phone, $linkedId: linkedId, $prec: linkPrecedence }
  );
  const rows = query<{ id: number }>(db, `SELECT last_insert_rowid() as id`);
  return rows[0].id;
}

function demoteToSecondary(db: Database, contactId: number, newPrimaryId: number): void {
  run(db,
    `UPDATE Contact SET linkPrecedence = 'secondary', linkedId = $pid, updatedAt = datetime('now')
     WHERE id = $id`,
    { $pid: newPrimaryId, $id: contactId }
  );
}

function relinkSecondaries(db: Database, oldPrimaryId: number, newPrimaryId: number): void {
  run(db,
    `UPDATE Contact SET linkedId = $pid, updatedAt = datetime('now')
     WHERE linkedId = $old AND deletedAt IS NULL`,
    { $pid: newPrimaryId, $old: oldPrimaryId }
  );
}

// ─── Build response ───────────────────────────────────────────────────────────

function buildResponse(db: Database, primary: Contact): ConsolidatedContact {
  const secondaries = findSecondaries(db, primary.id);

  const seenEmails = new Set<string>();
  const seenPhones = new Set<string>();
  const emails: string[] = [];
  const phoneNumbers: string[] = [];
  const secondaryContactIds: number[] = [];

  const addEmail = (e: string | null) => {
    if (e && !seenEmails.has(e)) { seenEmails.add(e); emails.push(e); }
  };
  const addPhone = (p: string | null) => {
    if (p && !seenPhones.has(p)) { seenPhones.add(p); phoneNumbers.push(p); }
  };

  addEmail(primary.email);
  addPhone(primary.phoneNumber);
  for (const s of secondaries) {
    addEmail(s.email);
    addPhone(s.phoneNumber);
    secondaryContactIds.push(s.id);
  }

  return { primaryContatctId: primary.id, emails, phoneNumbers, secondaryContactIds };
}

// ─── Main identify ────────────────────────────────────────────────────────────

export function identify(
  db: Database,
  email: string | null,
  phone: string | null
): ConsolidatedContact {

  // Step 1: find all matching contacts
  const matched = findMatchingContacts(db, email, phone);

  // Case A: no match → new primary
  if (matched.length === 0) {
    const newId = insertContact(db, email, phone, null, "primary");
    return buildResponse(db, findById(db, newId)!);
  }

  // Step 2: resolve each matched contact to its root primary
  const primaryMap = new Map<number, Contact>();
  for (const contact of matched) {
    let root: Contact | null = contact;
    if (root.linkPrecedence === "secondary") {
      root = findById(db, root.linkedId!);
      // guard against chains
      while (root && root.linkPrecedence === "secondary") {
        root = findById(db, root.linkedId!);
      }
    }
    if (root) primaryMap.set(root.id, root);
  }

  const primaries = Array.from(primaryMap.values());

  // Case B: single cluster
  if (primaries.length === 1) {
    const truePrimary = primaries[0];
    const cluster = [truePrimary, ...findSecondaries(db, truePrimary.id)];
    const exists = cluster.some(
      (c) => (email ? c.email === email : true) && (phone ? c.phoneNumber === phone : true)
    );
    if (!exists) insertContact(db, email, phone, truePrimary.id, "secondary");
    return buildResponse(db, truePrimary);
  }

  // Case C: multiple clusters → merge
  primaries.sort((a, b) => {
    const d = a.createdAt.localeCompare(b.createdAt);
    return d !== 0 ? d : a.id - b.id;
  });

  const [truePrimary, ...losers] = primaries;
  for (const loser of losers) {
    relinkSecondaries(db, loser.id, truePrimary.id);
    demoteToSecondary(db, loser.id, truePrimary.id);
  }

  const cluster = [truePrimary, ...findSecondaries(db, truePrimary.id)];
  const exists = cluster.some(
    (c) => (email ? c.email === email : true) && (phone ? c.phoneNumber === phone : true)
  );
  if (!exists) insertContact(db, email, phone, truePrimary.id, "secondary");

  return buildResponse(db, truePrimary);
}
