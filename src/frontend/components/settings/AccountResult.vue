<template>
  <div class="account-result" aria-live="polite">
    <p v-if="searching" class="result-line">
      <el-icon class="spin-icon"><Loading /></el-icon>正在查找这个 Token 所属的账户…
    </p>
    <div v-else-if="issue" class="panel-note warn">
      {{ issue }}
      <button v-if="failed" type="button" class="link-button" @click="$emit('retry')">重试</button>
    </div>
    <fieldset v-else-if="accounts.length > 1" class="account-choice">
      <legend>{{ question }}</legend>
      <label v-for="account in accounts" :key="account.id" class="account-option">
        <input v-model="accountId" type="radio" name="cloudflare-account" :value="account.id" />
        <span class="account-name">{{ account.name }}</span>
        <span class="account-id mono">{{ account.id }}</span>
      </label>
    </fieldset>
    <div v-else-if="match === 'conflict'" class="panel-note warn">
      这个 Token 属于账户「{{ accounts[0].name }}」，和上面的 Account ID 不同。
      <button type="button" class="link-button" @click="accountId = accounts[0].id">改用这个账户</button>
    </div>
    <p v-else-if="match === 'match'" class="result-line ok">
      <el-icon><CircleCheck /></el-icon>这个 Token 属于账户「{{ accounts[0].name }}」。
    </p>
  </div>
</template>

<script setup>
import { computed } from "vue";
import { CircleCheck, Loading } from "@element-plus/icons-vue";

const props = defineProps({
  accounts: { type: Array, required: true },
  match: { type: String, required: true },
  issue: { type: String, default: "" },
  failed: { type: Boolean, default: false },
  searching: { type: Boolean, default: false }
});
defineEmits(["retry"]);
const accountId = defineModel({ type: String, required: true });

const question = computed(() =>
  props.match === "conflict"
    ? "这个 Token 看不到上面的账户，请从它能访问的账户里选一个："
    : `这个 Token 可以访问 ${props.accounts.length} 个账户，请选择要管理的那一个：`
);
</script>

<style scoped>
.account-result:empty { display: none; }
.account-result .panel-note { margin: 0; }
.result-line { display: flex; align-items: center; gap: 6px; margin: 0; font-size: 12.5px; line-height: 1.5; color: var(--text-2); }
.result-line.ok .el-icon { color: var(--success); }
.link-button {
  padding: 0;
  border: none;
  background: transparent;
  color: var(--accent);
  font: inherit;
  font-weight: 600;
  cursor: pointer;
}
.account-choice { display: grid; gap: 8px; min-width: 0; margin: 0; padding: 0; border: none; }
.account-choice legend { margin-bottom: 8px; padding: 0; font-size: 12.5px; line-height: 1.5; color: var(--text-2); }
.account-option {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  gap: 2px 10px;
  align-items: center;
  padding: 10px 12px;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  cursor: pointer;
}
.account-option:has(input:checked) { border-color: var(--accent); background: var(--accent-soft); }
.account-option:has(input:focus-visible) { outline: 2px solid var(--accent); outline-offset: 2px; }
.account-option input { margin: 0; accent-color: var(--accent); }
.account-name { font-size: 13px; font-weight: 600; overflow-wrap: anywhere; }
.account-id { grid-column: 2; font-size: 11.5px; color: var(--text-2); overflow-wrap: anywhere; }
</style>
