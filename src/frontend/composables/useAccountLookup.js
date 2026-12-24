import { computed, onScopeDispose, shallowRef, watch } from "vue";
import { matchAccount } from "../utils/credentials.js";
import { useApi } from "./useApi.js";
import { useSettings } from "./useSettings.js";

const SETTLE_MS = 500;
// Shorter than any token: somebody is still typing.
const MIN_TOKEN_LENGTH = 20;

/** Finds the account of the token in the settings form and fills it in where that is safe. */
export function useAccountLookup() {
  const { api } = useApi();
  const { state } = useSettings();

  const accounts = shallowRef([]);
  const issue = shallowRef("");
  const failed = shallowRef(false);
  const searching = shallowRef(false);
  const match = computed(() => matchAccount(accounts.value, state.settingsForm.accountId.trim()));

  let filledIn = "";
  let timer = null;
  let latest = 0;

  function reset() {
    clearTimeout(timer);
    latest += 1;
    accounts.value = [];
    issue.value = "";
    failed.value = false;
    searching.value = false;
  }

  async function search() {
    reset();
    const ticket = latest;
    searching.value = true;
    try {
      const result = await api("/api/settings/cloudflare/accounts", {
        method: "POST",
        body: JSON.stringify({ apiToken: state.settingsForm.apiToken.trim() })
      });
      if (ticket !== latest) return;
      accounts.value = result.accounts;
      issue.value = result.issue || "";
      if (match.value === "single") {
        filledIn = result.accounts[0].id;
        state.settingsForm.accountId = filledIn;
      }
    } catch (error) {
      if (ticket !== latest) return;
      failed.value = true;
      issue.value = `没能查到账户：${error.message}`;
    } finally {
      if (ticket === latest) searching.value = false;
    }
  }

  watch(() => state.settingsForm.apiToken.trim(), (token) => {
    reset();
    // What was filled in for another token goes with it. What was saved or typed stays.
    if (filledIn && state.settingsForm.accountId === filledIn && filledIn !== state.savedAccountId) {
      state.settingsForm.accountId = "";
    }
    filledIn = "";
    if (token.length >= MIN_TOKEN_LENGTH) {
      searching.value = true;
      timer = setTimeout(search, SETTLE_MS);
    }
  }, { immediate: true });

  onScopeDispose(reset);

  return { accounts, issue, failed, searching, match, search };
}
