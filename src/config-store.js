"use strict";

const fs = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");
const {
  decryptText,
  encryptText,
  hashPassword,
  isEncryptedPayload
} = require("./crypto-utils");
const { writeFileAtomic } = require("./file-utils");

const CONFIG_PATH = path.resolve(process.cwd(), process.env.CONFIG_PATH || "config.json");
const CONFIG_TEMPLATE_PATH = path.resolve(process.cwd(), "config.example.json");
const SESSION_SECRET_PLACEHOLDER = "replace-this-session-secret-with-a-random-long-string";
const SECRET_KEY_PLACEHOLDERS = new Set([
  "replace-this-encryption-key-with-a-random-long-string",
  "replace-with-a-random-encryption-key"
]);

let didWarnAboutDirectoryConfigPath = false;
let lastChange = Promise.resolve();

async function resolveConfigFilePath() {
  const stat = await fs.stat(CONFIG_PATH).catch((error) => {
    if (error.code === "ENOENT") {
      return null;
    }

    throw error;
  });

  if (stat?.isDirectory()) {
    const nestedConfigPath = path.join(CONFIG_PATH, "config.json");
    if (!didWarnAboutDirectoryConfigPath) {
      console.warn(
        `[config-store] ${CONFIG_PATH} is a directory, using ${nestedConfigPath} as the config file path.`
      );
      didWarnAboutDirectoryConfigPath = true;
    }
    return nestedConfigPath;
  }

  return CONFIG_PATH;
}

async function loadTemplateConfig() {
  const raw = await fs.readFile(CONFIG_TEMPLATE_PATH, "utf8");
  return JSON.parse(raw);
}

async function ensureConfigFile() {
  const configFilePath = await resolveConfigFilePath();
  await fs.mkdir(path.dirname(configFilePath), { recursive: true });

  const exists = await fs.access(configFilePath).then(() => true).catch((error) => {
    if (error.code === "ENOENT") {
      return false;
    }

    throw error;
  });

  if (!exists) {
    const template = await loadTemplateConfig();
    await writeFileAtomic(configFilePath, `${JSON.stringify(template, null, 2)}\n`);
  }

  return configFilePath;
}

async function readConfig() {
  await lastChange;
  const configFilePath = await ensureConfigFile();
  const raw = await fs.readFile(configFilePath, "utf8");
  return JSON.parse(raw);
}

/**
 * Applies `change` to the config file and returns the result. Changes run one
 * after another, so none of them starts from a copy another one is replacing.
 */
function updateConfig(change) {
  const result = lastChange.then(async () => {
    const configFilePath = await ensureConfigFile();
    const [raw, { mode }] = await Promise.all([fs.readFile(configFilePath, "utf8"), fs.stat(configFilePath)]);
    const config = JSON.parse(raw);
    const before = JSON.stringify(config);
    change(config);
    if (JSON.stringify(config) !== before) {
      await writeFileAtomic(configFilePath, `${JSON.stringify(config, null, 2)}\n`, { mode: mode & 0o777 });
    }
    return config;
  });
  lastChange = result.catch(() => null);
  return result;
}

function fillInDefaults(config) {
  config.cloudflare = config.cloudflare || {};
  config.cloudflared = config.cloudflared || {};
  config.auth = config.auth || {};
  config.server = config.server || {};

  if (
    !config.auth.sessionSecret ||
    config.auth.sessionSecret === SESSION_SECRET_PLACEHOLDER
  ) {
    config.auth.sessionSecret = crypto.randomBytes(32).toString("hex");
  }

  if (
    !config.crypto?.secretKey ||
    SECRET_KEY_PLACEHOLDERS.has(config.crypto.secretKey)
  ) {
    config.crypto = config.crypto || {};
    config.crypto.secretKey = crypto.randomBytes(32).toString("hex");
  }

  delete config.cloudflared.runToken;
  delete config.cloudflared.metricsPort;

  if (config.cloudflare.encryptedAccountId && !isEncryptedPayload(config.cloudflare.encryptedAccountId)) {
    config.cloudflare.encryptedAccountId = encryptText(
      config.crypto.secretKey,
      config.cloudflare.encryptedAccountId
    );
  }

  if (config.cloudflare.encryptedApiToken && !isEncryptedPayload(config.cloudflare.encryptedApiToken)) {
    config.cloudflare.encryptedApiToken = encryptText(
      config.crypto.secretKey,
      config.cloudflare.encryptedApiToken
    );
  }

  if (config.cloudflare.accountId && !config.cloudflare.encryptedAccountId) {
    config.cloudflare.encryptedAccountId = encryptText(
      config.crypto.secretKey,
      config.cloudflare.accountId
    );
    delete config.cloudflare.accountId;
  }
}

function ensureConfig() {
  return updateConfig(fillInDefaults);
}

async function getPublicConfig() {
  const config = await readConfig();
  const accountId = config.cloudflare?.encryptedAccountId
    ? decryptText(config.crypto.secretKey, config.cloudflare.encryptedAccountId)
    : config.cloudflare?.accountId || "";
  const tokenConfigured = Boolean(config.cloudflare?.encryptedApiToken);

  return {
    server: config.server,
    auth: {
      username: config.auth?.username || ""
    },
    cloudflare: {
      accountId,
      tokenConfigured,
      maskedToken: tokenConfigured ? "********" : ""
    },
    cloudflared: {
      binaryPath: config.cloudflared?.binaryPath || "./bin/cloudflared",
      metricsHost: config.cloudflared?.metricsHost || "127.0.0.1"
    }
  };
}

async function getCloudflareCredentials() {
  const config = await readConfig();
  return {
    accountId: config.cloudflare?.encryptedAccountId
      ? decryptText(config.crypto.secretKey, config.cloudflare.encryptedAccountId)
      : config.cloudflare?.accountId || "",
    apiToken: config.cloudflare?.encryptedApiToken
      ? decryptText(config.crypto.secretKey, config.cloudflare.encryptedApiToken)
      : ""
  };
}

async function updateCloudflareCredentials({ accountId, apiToken }) {
  await updateConfig((config) => {
    if (typeof accountId === "string" && accountId.trim()) {
      config.cloudflare.encryptedAccountId = encryptText(
        config.crypto.secretKey,
        accountId.trim()
      );
      delete config.cloudflare.accountId;
    }

    if (typeof apiToken === "string" && apiToken.trim()) {
      config.cloudflare.encryptedApiToken = encryptText(
        config.crypto.secretKey,
        apiToken.trim()
      );
    }
  });
}

async function updateAuthPassword(newPassword) {
  await updateConfig((config) => {
    config.auth.passwordSalt = crypto.randomBytes(16).toString("hex");
    config.auth.passwordHash = hashPassword(newPassword, config.auth.passwordSalt);
  });
}

module.exports = {
  CONFIG_PATH,
  ensureConfig,
  getCloudflareCredentials,
  getPublicConfig,
  readConfig,
  updateAuthPassword,
  updateCloudflareCredentials
};
