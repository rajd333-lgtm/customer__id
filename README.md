# customer_id — Bitespeed Identity Reconciliation

> **GitHub:** `https://github.com/rajd333-lgtm/customer_id`
> **Live Endpoint:** `POST https://customer-id.onrender.com/identify`

---

## 📡 API

### `POST /identify`

**Request** (JSON Body):
```json
{
  "email": "mcfly@hillvalley.edu",
  "phoneNumber": "123456"
}
```

**Response** (200 OK):
```json
{
  "contact": {
    "primaryContatctId": 1,
    "emails": ["lorraine@hillvalley.edu", "mcfly@hillvalley.edu"],
    "phoneNumbers": ["123456"],
    "secondaryContactIds": [23]
  }
}
```

### `GET /health`
```json
{ "status": "ok" }
```

---

## 🗄️ ER Diagram

```
┌──────────────────────────────────────────────────────────┐
│                         Contact                          │
├──────────────────┬───────────────────────────────────────┤
│ id (PK)          │ INTEGER  NOT NULL  AUTOINCREMENT       │
│ phoneNumber      │ TEXT     NULLABLE                      │
│ email            │ TEXT     NULLABLE                      │
│ linkedId (FK)    │ INTEGER  NULLABLE → Contact.id         │
│ linkPrecedence   │ TEXT     'primary' | 'secondary'       │
│ createdAt        │ DATETIME NOT NULL                      │
│ updatedAt        │ DATETIME NOT NULL                      │
│ deletedAt        │ DATETIME NULLABLE  (soft delete)       │
└──────────────────┴───────────────────────────────────────┘

  Contact (secondary) ──── linkedId ────► Contact (primary)

  ┌─────────────────────────────────┐
  │  id=1  (PRIMARY)                │
  │  email: lorraine@hillvalley.edu │◄──┐
  │  linkedId: null                 │   │ linkedId
  └─────────────────────────────────┘   │
                                        │
  ┌─────────────────────────────────┐   │
  │  id=23  (SECONDARY)             │───┘
  │  email: mcfly@hillvalley.edu    │
  │  linkedId: 1                    │
  └─────────────────────────────────┘
```

---

## 🔄 Workflow

```
POST /identify { email?, phoneNumber? }
        │
        ▼
  Validate input ──── both null? ──► 400 Bad Request
        │
        ▼
  Query DB: find contacts WHERE
  email=? OR phoneNumber=?
        │
   ┌────┴────────────────┐
   │                     │
No match            Matches found
   │                     │
   ▼                     ▼
INSERT new        Resolve to root primaries
PRIMARY                  │
   │          ┌──────────┴──────────┐
   │     1 primary            2+ primaries
   │          │                     │
   │          ▼                     ▼
   │      CASE B               CASE C
   │    New info?              MERGE:
   │    → add SECONDARY        oldest wins,
   │                           demote others
   │          │                     │
   └────┬─────┘─────────────────────┘
        │
        ▼
  Build & return response
  { primaryContatctId, emails[],
    phoneNumbers[], secondaryContactIds[] }
```

---

## 🗂️ Project Structure

```
customer_id/
├── src/
│   ├── index.ts              # Express server + /identify route
│   ├── db.ts                 # sql.js setup & schema
│   ├── identityService.ts    # Reconciliation logic (A / B / C)
│   └── types.ts              # TypeScript interfaces
├── .env.example
├── .gitignore
├── package.json
├── tsconfig.json
└── README.md
```

---

## ⚙️ Environment Variables

| Variable | Default | Description |
|---|---|---|
| `PORT` | `3000` | HTTP port |
| `DB_PATH` | `./contacts.db` | SQLite database path |

---

*Built with **Node.js** · **TypeScript** · **Express** · **sql.js***
