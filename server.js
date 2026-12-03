import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, "public");
const PORT = Number(process.env.PORT) || 3000;

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".json": "application/json; charset=utf-8",
};

const COMPRESSIBLE_EXTS = new Set([".html", ".css", ".js", ".svg", ".json"]);

/**
 * Minifies CSS/JS/HTML lightly in memory and pre-compresses assets (Brotli + Gzip)
 * so mobile devices on 3G/4G download minimal bytes with zero runtime overhead.
 */
function minifyText(ext, content) {
  if (ext === ".css") {
    return content
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/\s+/g, " ")
      .replace(/\s*([{}:;,])\s*/g, "$1")
      .replace(/;}/g, "}")
      .trim();
  }
  if (ext === ".html") {
    return content
      .replace(/<!--[\s\S]*?-->/g, "")
      .replace(/>\s+</g, "><")
      .trim();
  }
  return content;
}

const assetCache = new Map();

function loadAssets(dir, base = "") {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    const urlPath = `${base}/${entry.name}`;

    if (entry.isDirectory()) {
      loadAssets(fullPath, urlPath);
      continue;
    }

    const ext = path.extname(entry.name).toLowerCase();
    const mime = MIME_TYPES[ext] || "application/octet-stream";
    let raw = fs.readFileSync(fullPath);

    if (ext === ".css" || ext === ".html") {
      raw = Buffer.from(minifyText(ext, raw.toString("utf8")), "utf8");
    }

    const etag = `"${crypto.createHash("sha1").update(raw).digest("hex").slice(0, 16)}"`;
    const isCompressible = COMPRESSIBLE_EXTS.has(ext);

    assetCache.set(urlPath, {
      mime,
      etag,
      isCodeAsset: ext === ".html" || ext === ".css" || ext === ".js",
      raw,
      br: isCompressible ? zlib.brotliCompressSync(raw) : null,
      gzip: isCompressible ? zlib.gzipSync(raw) : null,
    });
  }
}

loadAssets(PUBLIC_DIR);

const server = http.createServer((req, res) => {
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.writeHead(405, { "Content-Type": "text/plain; charset=utf-8" });
    return res.end("Method Not Allowed");
  }

  const reqPath = (req.url || "/").split("?")[0];

  if (reqPath === "/health") {
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
    return res.end('{"status":"ok"}');
  }

  const asset = assetCache.get(reqPath === "/" ? "/index.html" : reqPath);
  if (!asset) {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    return res.end("Not Found");
  }

  if (req.headers["if-none-match"] === asset.etag) {
    res.writeHead(304, { ETag: asset.etag });
    return res.end();
  }

  const acceptEncoding = req.headers["accept-encoding"] || "";
  let body = asset.raw;
  let encoding = null;

  if (asset.br && acceptEncoding.includes("br")) {
    body = asset.br;
    encoding = "br";
  } else if (asset.gzip && acceptEncoding.includes("gzip")) {
    body = asset.gzip;
    encoding = "gzip";
  }

  const headers = {
    "Content-Type": asset.mime,
    "Content-Length": body.length,
    ETag: asset.etag,
    "Cache-Control": asset.isCodeAsset
      ? "public, max-age=0, must-revalidate"
      : "public, max-age=604800",
    "X-Content-Type-Options": "nosniff",
  };

  if (encoding) {
    headers["Content-Encoding"] = encoding;
    headers.Vary = "Accept-Encoding";
  }

  res.writeHead(200, headers);
  if (req.method === "HEAD") {
    return res.end();
  }
  return res.end(body);
});

server.listen(PORT, () => {
  console.log(`Precim Benefícios Linktree rodando em http://localhost:${PORT}`);
});
