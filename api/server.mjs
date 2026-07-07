#!/usr/bin/env node
// Minimal local conversion API — Phase 3 MVP.
//
//   POST /convert   — raw body + header X-Filename: report.docx  →  .fxd bytes
//   GET  /health    — dependency check
//   GET  /formats   — supported extensions
//   GET  /*         — serves reader/ (when opened via http://localhost:3920)

import http from "node:http";
import { readFileSync, existsSync } from "node:fs";
import { join, dirname, extname, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { convertBufferToFxd, hasCommand, supportedFormats } from "../conversion/convert.mjs";

const PORT = Number(process.env.PORT || 3920);
const READER_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "reader");

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, X-Filename",
};

const READER_MIME = {
  ".html": "text/html; charset=utf-8",
  ".fxd": "application/zip",
  ".zip": "application/zip",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".json": "application/json",
};

function respond(res, status, headers, body) {
  res.writeHead(status, { ...CORS, ...headers });
  res.end(body);
}

function json(res, status, body) {
  respond(res, status, { "Content-Type": "application/json" }, JSON.stringify(body));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

function serveReader(res, pathname) {
  let rel = pathname === "/" ? "/index.html" : pathname;
  const safe = normalize(rel).replace(/^(\.\.(\/|\\|$))+/, "");
  const filePath = join(READER_DIR, safe);
  if (!filePath.startsWith(READER_DIR) || !existsSync(filePath)) {
    return false;
  }
  const ext = extname(filePath).toLowerCase();
  const mime = READER_MIME[ext] || "application/octet-stream";
  respond(res, 200, { "Content-Type": mime }, readFileSync(filePath));
  return true;
}

const server = http.createServer(async (req, res) => {
  if (req.method === "OPTIONS") {
    return respond(res, 204, {}, null);
  }

  const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);

  if (req.method === "GET" && url.pathname === "/health") {
    return json(res, 200, {
      ok: hasCommand("pandoc"),
      pandoc: hasCommand("pandoc"),
      pdftotext: hasCommand("pdftotext"),
    });
  }

  if (req.method === "GET" && url.pathname === "/formats") {
    return json(res, 200, { formats: supportedFormats() });
  }

  if (req.method === "POST" && url.pathname === "/convert") {
    const filename = req.headers["x-filename"] || url.searchParams.get("filename");
    if (!filename) {
      return json(res, 400, {
        error: "Missing X-Filename header or ?filename= query (e.g. report.docx)",
      });
    }
    if (!hasCommand("pandoc")) {
      return json(res, 503, { error: "pandoc not installed on server" });
    }

    try {
      const body = await readBody(req);
      if (!body.length) return json(res, 400, { error: "Empty request body" });

      const result = await convertBufferToFxd(body, filename);
      respond(res, 200, {
        "Content-Type": "application/zip",
        "Content-Disposition": `attachment; filename="${filename.replace(/\.[^.]+$/, "")}.fxd"`,
        "X-FXD-Profile": result.meta.profile || "",
        "X-FXD-Nodes": String(result.meta.nodeCount ?? ""),
        "X-FXD-Integrity": result.meta.integrityOk ? "ok" : "fail",
      }, result.buffer);
    } catch (e) {
      return json(res, 422, { error: e.message });
    }
    return;
  }

  if (req.method === "GET" && url.pathname === "/favicon.ico") {
    return respond(res, 204, {}, null);
  }

  if (req.method === "GET" && serveReader(res, url.pathname)) {
    return;
  }

  json(res, 404, {
    error: "Not found",
    endpoints: ["GET /", "GET /health", "GET /formats", "POST /convert"],
  });
});

server.listen(PORT, () => {
  console.log(`FXD reader + conversion API at http://localhost:${PORT}`);
  console.log(`  GET  /         reader UI`);
  console.log(`  POST /convert  (body = file bytes, header X-Filename: doc.md)`);
  console.log(`  GET  /health`);
});
