import express, { Request, Response, NextFunction } from "express";
import { getDb } from "./db";
import { identify } from "./identityService";
import { IdentifyRequest } from "./types";

const app = express();

app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// CORS
app.use((_req: Request, res: Response, next: NextFunction): void => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  next();
});

// ── Routes ────────────────────────────────────────────────────────────────────

app.post("/identify", async (req: Request, res: Response): Promise<void> => {
  const { email, phoneNumber } = req.body as IdentifyRequest;

  const normEmail =
    typeof email === "string" && email.trim().length > 0 ? email.trim() : null;

  const normPhone =
    typeof phoneNumber === "string" && phoneNumber.trim().length > 0
      ? phoneNumber.trim()
      : typeof phoneNumber === "number" && !isNaN(phoneNumber)
      ? String(phoneNumber)
      : null;

  if (!normEmail && !normPhone) {
    res.status(400).json({ error: "At least one of 'email' or 'phoneNumber' must be provided." });
    return;
  }

  try {
    const db = await getDb();
    const contact = identify(db, normEmail, normPhone);
    res.status(200).json({ contact });
  } catch (err) {
    console.error("[POST /identify] error:", err);
    res.status(500).json({ error: "Internal server error." });
  }
});

app.get("/health", (_req: Request, res: Response): void => {
  res.status(200).json({ status: "ok" });
});

app.get("/", (_req: Request, res: Response): void => {
  res.status(200).json({
    service: "Bitespeed Identity Reconciliation",
    endpoint: "POST /identify",
    health: "GET /health",
  });
});

app.use((err: Error, _req: Request, res: Response, _next: NextFunction): void => {
  console.error(err.stack);
  res.status(500).json({ error: "Internal server error." });
});

// ── Start — 0.0.0.0 so it's reachable on hosted platforms ───────────────────
const PORT = parseInt(process.env.PORT || "3000", 10);

app.listen(PORT, "0.0.0.0", () => {
  console.log(`✅  Server running on port ${PORT}`);
  console.log(`    POST http://0.0.0.0:${PORT}/identify`);
});

export default app;
