"use strict";

// Local stand-in for the two places official cloudflared builds come from:
// Cloudflare's package repository (/packages/...) and GitHub's API (/github/...).
// The packages it serves are real .deb and .tgz files wrapped around `binary`.

const crypto = require("node:crypto");
const http = require("node:http");
const zlib = require("node:zlib");

function sha256(buffer) {
  return crypto.createHash("sha256").update(buffer).digest("hex");
}

function tarEntry(name, content, type = "0", linkTarget = "") {
  const header = Buffer.alloc(512);
  header.write(name, 0);
  header.write("0000755\0", 100);
  header.write(`${content.length.toString(8).padStart(11, "0")}\0`, 124);
  header.write(type, 156);
  header.write(linkTarget, 157);
  return Buffer.concat([header, content, Buffer.alloc((512 - (content.length % 512)) % 512)]);
}

function createTarball(binary) {
  return zlib.gzipSync(
    Buffer.concat([
      tarEntry("./usr/bin/", Buffer.alloc(0), "5"),
      // A link of the same name comes first in some packages and must not be picked.
      tarEntry("./usr/local/bin/cloudflared", Buffer.alloc(0), "2", "/usr/bin/cloudflared"),
      tarEntry("./usr/bin/cloudflared", binary),
      Buffer.alloc(1024)
    ])
  );
}

function arMember(name, content) {
  const header = `${`${name}/`.padEnd(16)}${"0".padEnd(12)}${"0".padEnd(6)}${"0".padEnd(6)}${"100644".padEnd(8)}${String(content.length).padEnd(10)}\`\n`;
  return Buffer.concat([Buffer.from(header, "latin1"), content, Buffer.alloc(content.length % 2, "\n")]);
}

function createDeb(binary) {
  return Buffer.concat([
    Buffer.from("!<arch>\n"),
    arMember("debian-binary", Buffer.from("2.0\n")),
    arMember("control.tar.gz", Buffer.from("odd")), // odd length: members are padded to even
    arMember("data.tar.gz", createTarball(binary))
  ]);
}

/**
 * @param {object} release
 * @param {string} release.version
 * @param {Buffer|string} release.binary content of the executable
 * @param {boolean} [release.packagesDown] the package repository answers 503
 * @param {boolean|"packages"} [release.corrupt] files (of the package repository) do not match their checksum
 * @param {boolean} [release.stalled] a download starts and then nothing more arrives
 * @param {number} [release.seconds] how long the download takes, to see its progress
 */
async function createReleaseServer(release) {
  const { version, binary, packagesDown = false, corrupt = false, stalled = false, seconds = 0 } = release;
  const content = Buffer.from(binary);
  const deb = createDeb(content);
  const files = { deb, raw: content, tgz: createTarball(content) };
  const requests = [];

  async function sendFile(res, file) {
    const damaged = corrupt === "packages" ? file === files.deb : corrupt;
    const body = damaged ? Buffer.concat([file, Buffer.from("x")]) : file;
    if (stalled) {
      res.writeHead(200, { "Content-Length": body.length });
      res.write(body.subarray(0, 10));
      return;
    }
    const steps = seconds ? 20 * seconds : 1;
    const size = Math.ceil(body.length / steps);
    for (let start = 0; start < body.length; start += size) {
      res.write(body.subarray(start, start + size));
      await new Promise((resolve) => {
        setTimeout(resolve, seconds ? 50 : 0);
      });
    }
    res.end();
  }

  const server = http.createServer((req, res) => {
    requests.push(req.url);
    const origin = `http://${req.headers.host}`;
    if (req.url.startsWith("/packages/") && packagesDown) {
      res.writeHead(503).end();
    } else if (/^\/packages\/dists\/any\/main\/binary-\w+\/Packages$/.test(req.url)) {
      const stanza = (itemVersion, sum) =>
        `Package: cloudflared\nVersion: ${itemVersion}\nFilename: pool/cloudflared_${itemVersion}.deb\nSize: ${deb.length}\nSHA256: ${sum}\n`;
      res.end([stanza("2025.1.0", "0".repeat(64)), stanza(version, sha256(deb))].join("\n"));
    } else if (req.url === `/packages/pool/cloudflared_${version}.deb`) {
      sendFile(res, files.deb);
    } else if (req.url === "/github/releases/latest") {
      const assets = ["linux-amd64", "linux-arm64", "darwin-amd64.tgz", "darwin-arm64.tgz"].map((suffix) => {
        const file = suffix.endsWith(".tgz") ? files.tgz : files.raw;
        return {
          name: `cloudflared-${suffix}`,
          size: file.length,
          digest: `sha256:${sha256(file)}`,
          browser_download_url: `${origin}/github/files/${suffix}`
        };
      });
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ tag_name: version, assets }));
    } else if (req.url.startsWith("/github/files/")) {
      sendFile(res, req.url.endsWith(".tgz") ? files.tgz : files.raw);
    } else {
      res.writeHead(404).end();
    }
  });
  await new Promise((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });

  const base = `http://127.0.0.1:${server.address().port}`;
  return {
    requests,
    sources: { packagesUrl: `${base}/packages`, githubUrl: `${base}/github` },
    close: () => {
      server.closeAllConnections();
      return new Promise((resolve) => {
        server.close(resolve);
      });
    }
  };
}

module.exports = { createReleaseServer };
