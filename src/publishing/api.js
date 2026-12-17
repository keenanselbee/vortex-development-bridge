"use strict";
const fs = require("node:fs/promises");
const path = require("node:path");
const { hash } = require("../protocol/files");
const BASE = "https://api.nexusmods.com/v3";

function requestFailure(message, code, response, storageCode) {
  return Object.assign(new Error(message), { code, httpStatus: response?.status || null, storageCode: storageCode || null,
    outcome: response && response.status < 500 ? "http-rejection" : "unknown" });
}

async function api(method, route, body, options = {}) {
  if (!route.startsWith("/") || route.startsWith("//")) throw new Error("Invalid API route");
  const headers = { Accept: "application/json", "Content-Type": "application/json" };
  if (!options.public) {
    const key = process.env.NEXUS_API_KEY?.trim();
    if (!key) throw new Error("Set NEXUS_API_KEY in the publishing environment");
    headers.apikey = key;
  }
  let response;
  try {
    response = await fetch(BASE + route, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), redirect: "error", signal: AbortSignal.timeout(60000) });
  } catch { throw requestFailure(`Nexus ${method} request did not return a response; inspect the journal before retrying a write`, "NEXUS_TRANSPORT"); }
  if (!response.ok) throw requestFailure(`Nexus ${method} failed (HTTP ${response.status}); inspect the journal before retrying`, "NEXUS_HTTP", response);
  if (response.status === 204) return {};
  let document;
  try { document = await response.json(); }
  catch { throw requestFailure("Nexus returned invalid JSON; reconcile a write before retrying", "NEXUS_RESPONSE"); }
  // This documented endpoint returns its payload directly, unlike the data envelope elsewhere.
  if (method === "POST" && /^\/mod-file-versions\/[1-9][0-9]*\/download-repacked$/.test(route)) {
    let url;
    try { url = new URL(document?.download_url); } catch {}
    if (url?.protocol !== "https:" || url.username || url.password || !Number.isFinite(Date.parse(document?.expires_at))) {
      throw requestFailure("Unexpected repacked-download response; signed URL omitted", "NEXUS_RESPONSE");
    }
    return document;
  }
  if (!document || document.data === undefined) throw requestFailure("Unexpected Nexus response shape; reconcile a write before retrying", "NEXUS_RESPONSE");
  return document.data;
}

async function storage(method, url, body, headers) {
  if (new URL(url).protocol !== "https:") throw new Error("Upload storage must use HTTPS");
  let response;
  try { response = await fetch(url, { method, body, headers, redirect: "error", signal: AbortSignal.timeout(180000) }); }
  catch { throw requestFailure("Upload storage request failed; signed URL omitted; reconcile before retrying", "NEXUS_STORAGE_TRANSPORT"); }
  if (!response.ok) {
    // Never retain raw XML: it can echo signed URLs, headers or credentials.
    let storageCode;
    const allowed = ["AccessDenied", "SignatureDoesNotMatch", "BadDigest", "InvalidDigest", "ExpiredToken", "RequestTimeTooSkewed", "RequestExpired"];
    try {
      const reader = response.body?.getReader();
      if (reader) {
        let text = "";
        try {
          while (text.length < 8192) {
            const chunk = await reader.read();
            if (chunk.done) break;
            text += Buffer.from(chunk.value).toString("utf8").slice(0, 8192 - text.length);
          }
        } finally { await reader.cancel(); }
        const match = text.match(/<Code>([A-Za-z]+)<\/Code>/)?.[1];
        if (allowed.includes(match)) storageCode = match;
      }
    } catch {}
    throw requestFailure(`Upload storage failed (HTTP ${response.status}${storageCode ? "; " + storageCode : ""}); signed URL omitted; inspect the upload before retrying`, "NEXUS_STORAGE_HTTP", response, storageCode);
  }
  return { etag: response.headers.get("etag"), text: await response.text() };
}

async function upload(archive, progress, invoke = api, send = storage) {
  const size = (await fs.stat(archive)).size;
  let result;
  if (size <= 64 * 1024 * 1024) {
    const md5 = await hash(archive, "md5");
    result = await invoke("POST", "/uploads", { filename: path.basename(archive), size_bytes: size, md5 });
    if (!/^[a-zA-Z0-9-]+$/.test(result.id || "")) throw new Error("Unexpected upload ID");
    await progress({ phase: "upload-created", uploadId: result.id });
    // Nexus signs the filename as well as the digest; both headers must match.
    await send("PUT", result.presigned_url, await fs.readFile(archive), { "Content-Type": "application/octet-stream",
      "Content-Disposition": `attachment; filename="${path.basename(archive)}"`,
      "Content-MD5": Buffer.from(md5, "hex").toString("base64") });
  } else {
    result = await invoke("POST", "/uploads/multipart", { filename: path.basename(archive), size_bytes: size });
    if (!/^[a-zA-Z0-9-]+$/.test(result.id || "")) throw new Error("Unexpected upload ID");
    const partSize = result.part_size_bytes;
    if (!Number.isInteger(partSize) || partSize < 1 || partSize > 128 * 1024 * 1024 || result.part_presigned_urls?.length !== Math.ceil(size / partSize)) throw new Error("Unexpected multipart upload layout");
    await progress({ phase: "upload-created", uploadId: result.id });
    const handle = await fs.open(archive, "r");
    const parts = [];
    try {
      for (let i = 0; i < result.part_presigned_urls.length; i++) {
        const buffer = Buffer.alloc(Math.min(partSize, size - i * partSize));
        const { bytesRead } = await handle.read(buffer, 0, buffer.length, i * partSize);
        if (bytesRead !== buffer.length) throw new Error("Archive changed or could not be read fully");
        const response = await send("PUT", result.part_presigned_urls[i], buffer, { "Content-Type": "application/octet-stream" });
        if (!/^"?[a-fA-F0-9-]+"?$/.test(response.etag || "")) throw new Error("Unexpected multipart ETag");
        parts.push(`<Part><PartNumber>${i + 1}</PartNumber><ETag>${response.etag.replace(/"/g, "")}</ETag></Part>`);
      }
    } finally { await handle.close(); }
    const completed = await send("POST", result.complete_presigned_url, `<CompleteMultipartUpload>${parts.join("")}</CompleteMultipartUpload>`, { "Content-Type": "application/xml" });
    if (/<(?:\w+:)?Error[\s>]/.test(completed.text)) throw new Error("Storage rejected multipart completion");
  }
  await progress({ phase: "finalising-upload", uploadId: result.id });
  await invoke("POST", `/uploads/${result.id}/finalise`);
  const deadline = Date.now() + 180000;
  do {
    const current = await invoke("GET", `/uploads/${result.id}`);
    if (current.state === "available") return result.id;
    if (Date.now() >= deadline) throw new Error("Upload is still processing; inspect the journal before resuming");
    await new Promise(resolve => setTimeout(resolve, 2000));
  } while (true);
}
module.exports = { api, storage, upload };
