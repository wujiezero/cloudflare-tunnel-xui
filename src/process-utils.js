"use strict";

// Process inspection for connectors this panel process did not spawn itself
// (they were left running by an earlier one). `kill(pid, 0)` is not enough:
//   - it succeeds on a zombie, which PID 1 of a container may never reap;
//   - on Linux it succeeds on a *thread* ID, and a signal sent there reaches the
//     process owning the thread: another connector, or the panel itself. PIDs
//     start over in every container, so a stale pid file hits this easily.
// Only live process leaders are reported here, and callers compare the command
// line before they signal anything.

const fsp = require("node:fs/promises");
const { execFile } = require("node:child_process");

const IS_LINUX = process.platform === "linux";

function run(command, args) {
  return new Promise((resolve, reject) => {
    execFile(
      command,
      args,
      {
        encoding: "utf8",
        maxBuffer: 8 * 1024 * 1024,
        timeout: 5000,
        // Without a UTF-8 locale macOS prints "M-dM-8M--" for non-ASCII characters in paths.
        env: { ...process.env, LC_ALL: "en_US.UTF-8" }
      },
      (error, stdout) => (error ? reject(error) : resolve(stdout))
    );
  });
}

// 0 and negative numbers address process groups, 1 is init: never ours.
function isCandidatePid(pid) {
  return Number.isInteger(pid) && pid > 1;
}

async function readProcCommandLine(pid) {
  const raw = await fsp.readFile(`/proc/${pid}/cmdline`, "utf8");
  return raw.split("\0").filter(Boolean).join(" ");
}

async function isLiveProcessLeader(pid) {
  const status = await fsp.readFile(`/proc/${pid}/status`, "utf8");
  const state = /^State:\s+(\S)/m.exec(status)?.[1];
  const leader = Number(/^Tgid:\s+(\d+)/m.exec(status)?.[1]);
  return leader === pid && state !== "Z" && state !== "X";
}

function parsePsLine(line) {
  const match = /^\s*(\d+)\s+(\S+)\s+(.+?)\s*$/.exec(line);
  if (!match || match[2].startsWith("Z")) {
    return null;
  }
  return { pid: Number(match[1]), commandLine: match[3] };
}

/** The live process behind `pid`, or null for unused PIDs, zombies and threads. */
async function inspectProcess(pid) {
  if (!isCandidatePid(pid)) {
    return null;
  }
  try {
    if (IS_LINUX) {
      return (await isLiveProcessLeader(pid)) ? { pid, commandLine: await readProcCommandLine(pid) } : null;
    }
    return parsePsLine(await run("ps", ["-ww", "-o", "pid=,stat=,args=", "-p", String(pid)]));
  } catch (_error) {
    return null;
  }
}

/** Every live process whose command line contains `text`. */
async function findProcesses(text) {
  if (!IS_LINUX) {
    const output = await run("ps", ["-axww", "-o", "pid=,stat=,args="]).catch(() => "");
    return output
      .split("\n")
      .map(parsePsLine)
      .filter((item) => item && isCandidatePid(item.pid) && item.commandLine.includes(text));
  }

  const names = await fsp.readdir("/proc").catch(() => []);
  const matches = await Promise.all(
    names
      .filter((name) => /^\d+$/.test(name))
      .map(Number)
      .filter(isCandidatePid)
      .map(async (pid) => {
        try {
          const commandLine = await readProcCommandLine(pid);
          return commandLine.includes(text) && (await isLiveProcessLeader(pid)) ? { pid, commandLine } : null;
        } catch (_error) {
          return null; // Gone since readdir, or not ours to read.
        }
      })
  );
  return matches.filter(Boolean);
}

/** Path of a `*.log` file the process keeps open, "" when there is none. */
async function findOpenLogFile(pid) {
  if (!isCandidatePid(pid)) {
    return "";
  }
  let files = [];
  try {
    if (IS_LINUX) {
      const dir = `/proc/${pid}/fd`;
      const names = await fsp.readdir(dir);
      files = await Promise.all(names.map((name) => fsp.readlink(`${dir}/${name}`).catch(() => "")));
    } else {
      const output = await run("lsof", ["-p", String(pid), "-Fn"]);
      files = output
        .split("\n")
        .filter((line) => line.startsWith("n"))
        .map((line) => line.slice(1));
    }
  } catch (_error) {
    return "";
  }
  return files.find((file) => !file.startsWith("/dev/") && /\.log(\.\d+)?$/i.test(file)) || "";
}

module.exports = {
  findOpenLogFile,
  findProcesses,
  inspectProcess
};
