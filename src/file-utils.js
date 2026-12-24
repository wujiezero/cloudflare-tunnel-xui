"use strict";

const fsp = require("node:fs/promises");

let sequence = 0;

/**
 * Replaces a file in one step, so readers (and a crash halfway) see either the
 * old content or the new one, never half of it.
 */
async function writeFileAtomic(filePath, content, { mode = 0o600 } = {}) {
  sequence += 1;
  const temporary = `${filePath}.${process.pid}-${sequence}.tmp`;
  try {
    await fsp.writeFile(temporary, content, { mode });
    await fsp.rename(temporary, filePath);
  } catch (error) {
    await fsp.rm(temporary, { force: true }).catch(() => null);
    // A single file bind-mounted into a container (config.json) is a mount point:
    // it cannot be replaced, only rewritten in place.
    if (!["EBUSY", "EXDEV", "EACCES", "EPERM"].includes(error.code)) {
      throw error;
    }
    await fsp.writeFile(filePath, content, { mode });
  }
}

module.exports = { writeFileAtomic };
