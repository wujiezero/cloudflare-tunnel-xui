// The short permission keys of Cloudflare's token template links. Cloudflare
// ignores a key it does not know without saying so, which is why the labels are
// shown next to the link: whoever creates the token can compare.
export const TOKEN_PERMISSIONS = [
  { key: "argotunnel", type: "edit", label: "Cloudflare Tunnel：编辑" },
  { key: "dns", type: "edit", label: "DNS：编辑" },
  { key: "zone", type: "read", label: "Zone：读取" }
];

/** Cloudflare's page for creating a token, with everything the panel needs filled in. */
export function tokenTemplateUrl(name = "Cloudflare Tunnel XUI") {
  const permissions = JSON.stringify(TOKEN_PERMISSIONS.map(({ key, type }) => ({ key, type })));
  return "https://dash.cloudflare.com/profile/api-tokens" +
    `?permissionGroupKeys=${encodeURIComponent(permissions)}&accountId=*&zoneId=all&name=${encodeURIComponent(name)}`;
}

/** How the accounts of a token relate to the account ID in the form. */
export function matchAccount(accounts, accountId) {
  if (!accounts.length) return "unknown";
  if (accounts.some((account) => account.id === accountId)) return "match";
  if (accountId) return "conflict";
  return accounts.length === 1 ? "single" : "choose";
}
