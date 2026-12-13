/**
 * The HTTP routes the UI uses (frontend/lib/run-source.ts):
 *   POST /api/runs                 start a run → { runId }
 *   GET  /api/runs/:id/events      server-sent events: every event so far, then live ones
 *   GET  /api/runs                 recent runs for the sidebar → { runs: RunSummary[] }
 *   GET  /api/runs/:id/source      the code under test → { fileName, code }
 *   GET  /api/health               { ok, activeRun }
 */
import express, { type NextFunction, type Request, type Response } from "express";
import { BadRequest, Busy, checkRequest, type RunManager } from "./runs.ts";

/** Pages allowed to call the API: the UI on this machine only. */
const ALLOWED_ORIGINS = new Set(["http://localhost:3000", "http://127.0.0.1:3000"]);

export function createApp(runs: RunManager) {
  const app = express();
  app.disable("x-powered-by");
  app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (origin && ALLOWED_ORIGINS.has(origin)) {
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Vary", "Origin");
      res.setHeader("Access-Control-Allow-Headers", "content-type");
      res.setHeader("Access-Control-Allow-Methods", "GET, POST");
    }
    if (req.method === "OPTIONS") {
      res.sendStatus(204);
      return;
    }
    next();
  });
  app.use(express.json({ limit: "300kb" }));

  app.get("/api/health", (_req, res) => {
    res.json({ ok: true, activeRun: runs.active });
  });

  app.get("/api/runs", (_req, res) => {
    res.json({ runs: runs.list() });
  });

  app.post("/api/runs", (req, res) => {
    const request = checkRequest(req.body);
    const runId = runs.start(request);
    res.status(201).json({ runId });
  });

  app.get("/api/runs/:id/source", (req, res) => {
    const src = runs.source(req.params.id);
    if (!src) res.status(404).json({ error: `No saved code for run ${req.params.id}.` });
    else res.json(src);
  });

  app.get("/api/runs/:id/events", (req, res) => {
    if (!runs.has(req.params.id)) {
      res.status(404).json({ error: `No run ${req.params.id}.` });
      return;
    }
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
    res.write(": connected\n\n");
    let open = true;
    const stop = runs.subscribe(req.params.id, (e) => {
      if (open) res.write(`data: ${JSON.stringify(e)}\n\n`);
    });
    const ping = setInterval(() => res.write(": ping\n\n"), 15_000);
    req.on("close", () => {
      open = false;
      clearInterval(ping);
      stop?.();
    });
  });

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof BadRequest) res.status(400).json({ error: err.message });
    else if (err instanceof Busy) res.status(409).json({ error: err.message });
    else if (err instanceof SyntaxError) res.status(400).json({ error: "The request body is not valid JSON." });
    else res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  });
  return app;
}
