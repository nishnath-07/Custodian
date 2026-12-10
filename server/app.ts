import express from "express";
import multer from "multer";
import { repo } from "./db";
import { isGeminiConfigured } from "./gemini";
import { seedRealisticDemoData } from "./seed";
import {
  getStaffAuthStatus,
  requireStaffAuth,
  type StaffRequest,
} from "./auth";
import { InvalidImageError } from "./storage";
import { reportsRouter } from "./routes/reports";
import { verifyRouter } from "./routes/verify";
import { notificationsRouter } from "./routes/notifications";
import { adminRouter } from "./routes/admin";

const ONE_HOUR_MS = 60 * 60 * 1000;

export function createApp(): express.Express {
  const app = express();

  // Trust exactly 1 proxy hop (prevents X-Forwarded-For rate-limit spoofing)
  app.set("trust proxy", 1);

  // Strict security headers on all responses
  app.use((_req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    res.setHeader(
      "Permissions-Policy",
      "camera=(self), microphone=(), geolocation=(self)"
    );
    next();
  });

  app.use(express.json({ limit: "20mb" }));
  app.use(express.urlencoded({ extended: true, limit: "20mb" }));

  // --- HEALTH / CAPABILITIES ---
  app.get("/api/health", (_req, res) => {
    res.json({
      ok: true,
      gemini_configured: isGeminiConfigured(),
      staff_auth: getStaffAuthStatus(),
    });
  });

  // --- ONE-CLICK DEMO SEED (Protected in production & rate-limited 5/hour per IP) ---
  app.post(
    "/api/seed",
    (req: StaffRequest, res, next) => {
      if (
        process.env.NODE_ENV === "production" &&
        process.env.ALLOW_PUBLIC_DEMO_SEED !== "true"
      ) {
        requireStaffAuth(req, res, next);
        return;
      }
      next();
    },
    async (req, res) => {
      try {
        const clientIp = req.ip || req.socket.remoteAddress || "unknown";
        const rateCheck = repo.checkAndRecordRateLimit(
          `seed:${clientIp}`,
          5,
          ONE_HOUR_MS
        );
        if (!rateCheck.allowed) {
          res.status(429).json({
            error: "Rate limit exceeded (max 5 demo seeds per hour).",
          });
          return;
        }

        const summary = await seedRealisticDemoData();
        res.json({ ok: true, ...summary });
      } catch (err) {
        console.error("[POST /api/seed] error:", err);
        res.status(500).json({ error: "Failed to seed demo data." });
      }
    }
  );

  // --- MODULAR API ROUTERS ---
  app.use(reportsRouter);
  app.use(verifyRouter);
  app.use(notificationsRouter);
  app.use(adminRouter);

  // Global error handler (never leaks raw internal err.message on 500)
  app.use(
    (
      err: unknown,
      _req: express.Request,
      res: express.Response,
      _next: express.NextFunction
    ) => {
      if (err instanceof InvalidImageError) {
        res.status(400).json({ error: err.message });
        return;
      }
      if (err instanceof multer.MulterError) {
        res.status(400).json({ error: "Invalid file upload." });
        return;
      }
      if (
        typeof err === "object" &&
        err !== null &&
        "type" in err &&
        (err as { type?: string }).type === "entity.parse.failed"
      ) {
        res.status(400).json({ error: "Malformed JSON request body." });
        return;
      }

      console.error("[express] unhandled error:", err);
      res.status(500).json({ error: "Internal server error." });
    }
  );

  return app;
}
