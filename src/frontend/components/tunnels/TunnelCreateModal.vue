<template>
  <el-dialog
    :model-value="modelValue"
    width="440px"
    class="panel-dialog create-modal"
    append-to-body
    title="新建 Tunnel"
    @update:model-value="$emit('update:modelValue', $event)"
    @opened="focusName"
    @closed="resetForm"
  >
    <form class="create-form" @submit.prevent="handleCreate">
      <label class="field-label" for="create-tunnel-name">Tunnel 名称</label>
      <el-input
        id="create-tunnel-name"
        ref="nameInputRef"
        v-model="form.name"
        placeholder="例如 home-server"
        size="large"
        maxlength="64"
        autocapitalize="off"
        autocorrect="off"
        autocomplete="off"
        spellcheck="false"
        enterkeyhint="done"
      />
      <p class="modal-hint">创建后会自动打开编辑面板，继续添加路由映射。</p>

      <button type="button" class="advanced-toggle" :aria-expanded="showAdvanced" @click="showAdvanced = !showAdvanced">
        <el-icon class="chevron" :class="{ open: showAdvanced }"><ArrowRight /></el-icon>
        高级选项
      </button>
      <transition name="collapse-fade">
        <div v-if="showAdvanced" class="advanced-panel">
          <label class="field-label" for="create-tunnel-secret">Tunnel 密钥（可选）</label>
          <el-input
            id="create-tunnel-secret"
            v-model="form.tunnelSecret"
            placeholder="留空则自动生成"
            autocapitalize="off"
            autocorrect="off"
            autocomplete="off"
            spellcheck="false"
          />
          <p class="modal-hint" :class="{ err: secretTooShort }">自定义密钥至少需要 32 个字符。</p>
        </div>
      </transition>
      <!-- Lets the iOS keyboard "Done/Go" key submit the form. -->
      <button type="submit" hidden></button>
    </form>

    <template #footer>
      <el-button @click="$emit('update:modelValue', false)">取消</el-button>
      <el-button type="primary" :loading="creating" :disabled="!canCreate" @click="handleCreate">创建</el-button>
    </template>
  </el-dialog>
</template>

<script setup>
import { computed, reactive, ref } from "vue";
import { ArrowRight } from "@element-plus/icons-vue";
import { useTunnels } from "../../composables/useTunnels.js";
import { useApi } from "../../composables/useApi.js";
import { useViewport } from "../../composables/useViewport.js";

defineProps({
  modelValue: { type: Boolean, default: false }
});
const emit = defineEmits(["update:modelValue", "created"]);

const { createTunnel } = useTunnels();
const { notify } = useApi();
const { viewport } = useViewport();

const creating = ref(false);
const showAdvanced = ref(false);
const nameInputRef = ref(null);
const form = reactive({ name: "", tunnelSecret: "" });
const secretTooShort = computed(() => {
  const { length } = new TextEncoder().encode(form.tunnelSecret.trim());
  return length > 0 && length < 32;
});
const canCreate = computed(() => Boolean(form.name.trim()) && !secretTooShort.value);

function resetForm() {
  form.name = "";
  form.tunnelSecret = "";
  showAdvanced.value = false;
  creating.value = false;
}

function focusName() {
  // Auto-focusing inside a sheet that is still animating makes iOS jump the
  // viewport around; on phones let the user tap the field instead.
  if (!viewport.isTouch) nameInputRef.value?.focus();
}

async function handleCreate() {
  if (creating.value || !canCreate.value) return;
  creating.value = true;
  try {
    const tunnel = await createTunnel({ name: form.name.trim(), tunnelSecret: form.tunnelSecret.trim() });
    emit("update:modelValue", false);
    emit("created", tunnel);
  } catch (e) {
    notify(e.message, "error");
  } finally {
    creating.value = false;
  }
}
</script>

<style scoped>
.field-label { display: block; font-size: 12px; font-weight: 600; color: var(--text-2); margin-bottom: 6px; }
.modal-hint { margin: 8px 0 0; font-size: 12.5px; color: var(--text-2); line-height: 1.5; }
.modal-hint.err { color: var(--danger); }
.advanced-toggle {
  display: flex;
  align-items: center;
  gap: 6px;
  min-height: 32px;
  margin-top: 12px;
  padding: 0;
  border: none;
  background: transparent;
  color: var(--text-2);
  font-size: 12.5px;
  font-weight: 600;
  cursor: pointer;
}
.advanced-toggle:hover { color: var(--accent); }
.advanced-toggle .chevron { font-size: 11px; transition: transform var(--motion-fast) var(--motion-ease); }
.advanced-toggle .chevron.open { transform: rotate(90deg); }
.advanced-panel { margin-top: 8px; }
</style>
