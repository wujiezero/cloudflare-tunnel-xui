"use strict";

// Finds, downloads and unpacks official cloudflared builds.
//
// Sources, in order of preference:
//   1. pkg.cloudflare.com, Cloudflare's own package repository (Linux only).
//      It stays reachable where GitHub's download CDN is slow or blocked, and
//      its packages are half the size.
//   2. GitHub releases.
// Both publish a SHA-256 for every file and nothing is used without a match.

const crypto = require("node:crypto");
const os = require("node:os");
const path = require("node:path");
const zlib = require("node:zlib");
const { promisify } = require("node:util");

const gunzip = promisify(zlib.gunzip);

const LOOKUP_TIMEOUT_MS = 15 * 1000;
const STALL_TIMEOUT_MS = 30 * 1000;
const DOWNLOAD_TIMEOUT_MS = 15 * 60 * 1000;
const MAX_DOWNLOAD_BYTES = 200 * 1024 * 1024;
const MAX_UNPACKED_BYTES = 400 * 1024 * 1024;

const ARCH_NAMES = { x64: "amd64", arm64: "arm64" };

function getTarget({ platform = os.platform(), arch = os.arch() } = {}) {
  const archName = ARCH_NAMES[arch];
  if (!archName || !["linux", "darwin"].includes(platform)) {
    throw new Error(`当前系统暂不支持自动下载 cloudflared：${platform}-${arch}`);
  }
  return { platform, archName };
}

function parseVersion(text) {
  return /(\d{4}\.\d+\.\d+)/.exec(String(text || ""))?.[1] || "";
}

/** Negative, zero or positive like any comparator; an unknown version is the oldest. */
function compareVersions(a, b) {
  const left = parseVersion(a).split(".").map(Number);
  const right = parseVersion(b).split(".").map(Number);
  for (let index = 0; index < 3; index += 1) {
    const difference = (left[index] || 0) - (right[index] || 0);
    if (difference) {
      return difference;
    }
  }
  return 0;
}

function describeFetchError(error) {
  if (error?.name === "TimeoutError") {
    return "连接超时";
  }
  return error?.cause?.code || error?.cause?.message || error?.message || "未知错误";
}

async function fetchOk(url, options = {}) {
  const response = await fetch(url, options);
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }
  return response;
}

// Debian "Packages" index: stanzas of "Key: value" lines separated by blank lines.
function parsePackageIndex(text) {
  return String(text)
    .split(/\n\s*\n/)
    .map((stanza) => Object.fromEntries([...stanza.matchAll(/^([\w-]+): (.*)$/gm)].map((match) => [match[1], match[2].trim()])))
    .filter((item) => item.Package === "cloudflared" && item.Filename && item.SHA256 && parseVersion(item.Version))
    .sort((a, b) => compareVersions(b.Version, a.Version));
}

async function lookupPackageRepository(target, urls) {
  const url = `${urls.packages}/dists/any/main/binary-${target.archName}/Packages`;
  const response = await fetchOk(url, { signal: AbortSignal.timeout(LOOKUP_TIMEOUT_MS) });
  const [newest] = parsePackageIndex(await response.text());
  if (!newest) {
    throw new Error("软件源里没有 cloudflared");
  }
  return {
    version: parseVersion(newest.Version),
    url: `${urls.packages}/${newest.Filename}`,
    sha256: newest.SHA256.toLowerCase(),
    size: Number(newest.Size) || 0,
    format: "deb"
  };
}

async function lookupGithub(target, urls) {
  const archive = target.platform === "darwin";
  const assetName = `cloudflared-${target.platform}-${target.archName}${archive ? ".tgz" : ""}`;
  const response = await fetchOk(`${urls.github}/releases/latest`, {
    headers: { Accept: "application/vnd.github+json" },
    signal: AbortSignal.timeout(LOOKUP_TIMEOUT_MS)
  });
  const release = await response.json();
  const asset = (release.assets || []).find((item) => item.name === assetName);
  // `digest` is what GitHub computed for the file it serves. The checksums in the
  // release notes are not usable: for the macOS archives they do not match it.
  const sha256 = /^sha256:([0-9a-f]{64})$/i.exec(asset?.digest || "")?.[1];
  if (!asset || !sha256 || !parseVersion(release.tag_name)) {
    throw new Error(`发布页里没有可校验的 ${assetName}`);
  }
  return {
    version: parseVersion(release.tag_name),
    url: asset.browser_download_url,
    sha256: sha256.toLowerCase(),
    size: Number(asset.size) || 0,
    format: archive ? "tgz" : "raw"
  };
}

function getSources(target, options = {}) {
  const urls = {
    packages: options.packagesUrl || process.env.CLOUDFLARED_PACKAGES_URL || "https://pkg.cloudflare.com/cloudflared",
    github: options.githubUrl || process.env.CLOUDFLARED_GITHUB_URL || "https://api.github.com/repos/cloudflare/cloudflared"
  };
  const sources = [{ name: new URL(urls.github).host.replace(/^api\./, ""), lookup: () => lookupGithub(target, urls) }];
  if (target.platform === "linux") {
    sources.unshift({ name: new URL(urls.packages).host, lookup: () => lookupPackageRepository(target, urls) });
  }
  return sources;
}

async function firstSuccess(sources, attempt, failurePrefix) {
  const failures = [];
  for (const source of sources) {
    try {
      return await attempt(source);
    } catch (error) {
      failures.push(`${source.name}：${describeFetchError(error)}`);
    }
  }
  throw new Error(`${failurePrefix}（${failures.join("；")}）`);
}

/** Newest official version, without downloading it. */
async function findLatestRelease(options = {}) {
  const sources = getSources(getTarget(options), options);
  return firstSuccess(
    sources,
    async (source) => ({ ...(await source.lookup()), source: source.name }),
    "无法查询 cloudflared 最新版本"
  );
}

async function downloadVerified(release, { onProgress, stallTimeoutMs = STALL_TIMEOUT_MS } = {}) {
  const controller = new AbortController();
  const abort = (message) => controller.abort(new Error(message));
  const overall = setTimeout(() => abort("下载耗时过长"), DOWNLOAD_TIMEOUT_MS);
  let stall = null;
  const resetStall = () => {
    clearTimeout(stall);
    stall = setTimeout(() => abort(`连续 ${Math.round(stallTimeoutMs / 1000)} 秒没有收到数据`), stallTimeoutMs);
  };

  try {
    resetStall();
    const response = await fetchOk(release.url, { signal: controller.signal });
    const totalBytes = Number(response.headers.get("content-length")) || release.size || 0;
    const hash = crypto.createHash("sha256");
    const chunks = [];
    let receivedBytes = 0;
    for await (const chunk of response.body) {
      resetStall();
      receivedBytes += chunk.length;
      if (receivedBytes > MAX_DOWNLOAD_BYTES) {
        throw new Error("文件大小异常");
      }
      hash.update(chunk);
      chunks.push(chunk);
      onProgress?.({ receivedBytes, totalBytes });
    }
    if (hash.digest("hex") !== release.sha256) {
      throw new Error("SHA-256 校验不一致，已丢弃下载内容");
    }
    return Buffer.concat(chunks);
  } finally {
    clearTimeout(overall);
    clearTimeout(stall);
  }
}

// A .deb is an `ar` archive: 8 magic bytes, then members with a 60-byte header
// (name in 0-15, decimal size in 48-57) and content padded to an even length.
function readDebPayload(buffer) {
  if (buffer.toString("latin1", 0, 8) !== "!<arch>\n") {
    throw new Error("不是有效的 deb 包");
  }
  let offset = 8;
  while (offset + 60 <= buffer.length) {
    const name = buffer.toString("latin1", offset, offset + 16).trim().replace(/\/$/, "");
    const size = Number.parseInt(buffer.toString("latin1", offset + 48, offset + 58), 10);
    const start = offset + 60;
    if (!(size >= 0) || start + size > buffer.length) {
      throw new Error("deb 包内容不完整");
    }
    if (name === "data.tar.gz") {
      return buffer.subarray(start, start + size);
    }
    offset = start + size + (size % 2);
  }
  throw new Error("deb 包里没有 data.tar.gz");
}

function readTarFile(buffer, fileName) {
  const text = (start, end) => buffer.toString("latin1", start, end).split("\0")[0].trim();
  let offset = 0;
  while (offset + 512 <= buffer.length && buffer[offset] !== 0) {
    const size = Number.parseInt(text(offset + 124, offset + 136) || "0", 8);
    const type = buffer[offset + 156];
    const start = offset + 512;
    if (!(size >= 0) || start + size > buffer.length) {
      throw new Error("压缩包内容不完整");
    }
    // "0" or NUL marks a regular file; links and metadata entries are skipped.
    if ((type === 0x30 || type === 0) && path.posix.basename(text(offset, offset + 100)) === fileName) {
      return buffer.subarray(start, start + size);
    }
    offset = start + Math.ceil(size / 512) * 512;
  }
  throw new Error(`压缩包里没有 ${fileName}`);
}

async function unpackBinary(buffer, format) {
  if (format === "raw") {
    return buffer;
  }
  const compressed = format === "deb" ? readDebPayload(buffer) : buffer;
  return readTarFile(await gunzip(compressed, { maxOutputLength: MAX_UNPACKED_BYTES }), "cloudflared");
}

/**
 * Downloads the newest release and returns the unpacked executable.
 * Falls through to the next source when one cannot be reached or fails its checksum.
 */
async function downloadLatestBinary({ onSource, onProgress, stallTimeoutMs, ...options } = {}) {
  const sources = getSources(getTarget(options), options);
  return firstSuccess(
    sources,
    async (source) => {
      const release = { ...(await source.lookup()), source: source.name };
      onSource?.(release);
      const content = await downloadVerified(release, { onProgress, stallTimeoutMs });
      return { release, binary: await unpackBinary(content, release.format) };
    },
    "下载 cloudflared 失败"
  );
}

module.exports = {
  compareVersions,
  downloadLatestBinary,
  findLatestRelease,
  parseVersion
};
