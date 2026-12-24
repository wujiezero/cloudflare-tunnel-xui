<template>
  <div class="mapping-row surface-card" :class="{ invalid: error }">
    <div class="mapping-head">
      <span class="mapping-badge">{{ index + 1 }}</span>
      <label class="mapping-label" :for="`${id}-hostname`">公网域名</label>
      <a v-if="published" class="open-link" :href="publicUrl" target="_blank" rel="noopener">访问<el-icon><TopRight /></el-icon></a>
    </div>
    <div class="input-group">
      <el-icon class="input-group-icon"><Link /></el-icon>
      <input
        :id="`${id}-hostname`"
        ref="hostnameInput"
        :value="mapping.hostname"
        class="bare-input mono"
        placeholder="sub.example.com"
        inputmode="url"
        autocapitalize="off"
        autocorrect="off"
        autocomplete="off"
        spellcheck="false"
        enterkeyhint="next"
        @input="update({ hostname: $event.target.value })"
      />
    </div>

    <div class="mapping-head">
      <span class="mapping-badge outlined"><el-icon><Bottom /></el-icon></span>
      <label class="mapping-label" :for="`${id}-service`">本地服务</label>
    </div>
    <div class="input-group" :class="{ 'with-scheme': http }">
      <template v-if="http">
        <button
          v-for="scheme in ['http', 'https']"
          :key="scheme"
          type="button"
          class="scheme-button mono"
          :class="{ active: http.scheme === scheme }"
          :aria-pressed="http.scheme === scheme"
          @click="update({ service: `${scheme}://${http.address}` })"
        >{{ scheme }}</button>
        <span class="scheme-separator mono">://</span>
      </template>
      <el-icon v-else class="input-group-icon"><Monitor /></el-icon>
      <input
        :id="`${id}-service`"
        :value="http ? http.address : mapping.service"
        class="bare-input mono"
        :placeholder="http ? 'localhost:8080' : 'tcp://localhost:2222'"
        inputmode="url"
        autocapitalize="off"
        autocorrect="off"
        autocomplete="off"
        spellcheck="false"
        @input="setAddress($event.target.value)"
      />
      <button v-if="http" type="button" class="scheme-other" title="改用 tcp、ssh、unix 等其他协议" @click="update({ service: 'tcp://' })">其他</button>
      <button v-else type="button" class="scheme-other" @click="update({ service: 'http://' })">HTTP</button>
    </div>

    <div class="mapping-tail">
      <div class="input-group path-group">
        <input
          :value="mapping.path"
          class="bare-input mono"
          placeholder="路径（可选），如 /api"
          aria-label="路径"
          autocapitalize="off"
          autocorrect="off"
          autocomplete="off"
          spellcheck="false"
          @input="update({ path: $event.target.value })"
        />
      </div>
      <div class="mapping-actions">
        <button type="button" class="icon-button" title="测试源站" aria-label="测试源站" :disabled="testing" @click="test">
          <el-icon :class="{ 'spin-icon': testing }"><component :is="testing ? Loading : Aim" /></el-icon>
        </button>
        <button
          type="button"
          class="icon-button"
          :class="{ marked: hasSettings }"
          :aria-expanded="expanded"
          title="高级选项"
          aria-label="高级选项"
          @click="expanded = !expanded"
        >
          <el-icon><Operation /></el-icon>
        </button>
        <button type="button" class="icon-button danger" title="删除路由" aria-label="删除路由" @click="$emit('remove')">
          <el-icon><Delete /></el-icon>
        </button>
      </div>
    </div>

    <p v-if="testResult" class="mapping-note" :class="testResult.ok ? 'ok' : 'err'">
      <el-icon><component :is="testResult.ok ? CircleCheck : CircleClose" /></el-icon>
      <span>{{ testResult.message }}</span>
    </p>
    <p v-if="error" class="mapping-note err"><el-icon><WarningFilled /></el-icon><span>{{ error }}</span></p>
    <p v-else-if="shadowedBy >= 0" class="mapping-note warn">
      <el-icon><WarningFilled /></el-icon>
      <span>
        这条路由不会生效：请求会先被第 {{ shadowedBy + 1 }} 条匹配走。
        <button type="button" class="text-button" @click="$emit('move', shadowedBy)">移到它前面</button>
      </span>
    </p>

    <transition name="collapse-fade">
      <div v-if="expanded" class="advanced-options">
        <label v-for="item in SWITCHES" :key="item.name" class="advanced-switch">
          <input
            type="checkbox"
            :checked="mapping.originRequest[item.name]"
            @change="update({ originRequest: { ...mapping.originRequest, [item.name]: $event.target.checked } })"
          />
          <span>
            <span class="advanced-title">{{ item.title }}</span>
            <span class="advanced-description">{{ item.name }} · {{ item.description }}</span>
          </span>
        </label>
        <p v-if="otherSettings.length" class="advanced-others">
          还有在别处设置的 <span class="mono">{{ otherSettings.join("、") }}</span>，保存时会原样保留。
        </p>
      </div>
    </transition>
  </div>
</template>

<script setup>
import { computed, onMounted, shallowRef, useId, useTemplateRef, watch } from "vue";
import {
  Aim, Bottom, CircleCheck, CircleClose, Delete, Link, Loading, Monitor, Operation, TopRight, WarningFilled
} from "@element-plus/icons-vue";
import { useTunnels } from "../../composables/useTunnels.js";
import { listOtherSettings } from "../../utils/mappings.js";

const SWITCHES = [
  { name: "noTLSVerify", title: "跳过源站 TLS 校验", description: "源站使用自签名证书时打开" },
  { name: "disableChunkedEncoding", title: "禁用分块传输编码", description: "兼容旧版 Web 服务器" },
  { name: "http2Origin", title: "使用 HTTP/2 连接源站", description: "源站需要支持 H2" }
];
const HTTP_SERVICE = /^(https?):\/\/(.*)$/i;

const mapping = defineModel({ type: Object, required: true });
const props = defineProps({
  tunnelId: { type: String, required: true },
  index: { type: Number, required: true },
  error: { type: String, default: "" },
  // Index of an earlier route that already matches everything this one would.
  shadowedBy: { type: Number, default: -1 },
  // The hostname is in effect, so there is something to visit.
  published: { type: Boolean, default: false },
  // Put the cursor into a row that was just added.
  autofocus: { type: Boolean, default: false }
});
defineEmits(["remove", "move"]);

const { testOrigin } = useTunnels();
const id = useId();
const expanded = shallowRef(false);

function update(changes) {
  mapping.value = { ...mapping.value, ...changes };
}

/** Scheme and address of an http(s) service; null for every other kind. */
const http = computed(() => {
  const match = HTTP_SERVICE.exec(mapping.value.service || "http://");
  return match ? { scheme: match[1].toLowerCase(), address: match[2] } : null;
});

function setAddress(text) {
  const value = text.trim();
  // A pasted URL brings its own scheme.
  const isUrl = !http.value || HTTP_SERVICE.test(value);
  update({ service: isUrl ? value : `${http.value.scheme}://${value}` });
}

const publicUrl = computed(() => {
  // Paths are regular expressions; only a plain one can be opened.
  const path = /^\/[\w./-]*$/.test(mapping.value.path) ? mapping.value.path : "";
  return `https://${mapping.value.hostname}${path}`;
});
const otherSettings = computed(() => listOtherSettings(mapping.value));
const hasSettings = computed(
  () => otherSettings.value.length > 0 || SWITCHES.some((item) => mapping.value.originRequest[item.name])
);

const testing = shallowRef(false);
const testResult = shallowRef(null); // { ok, message }

async function test() {
  testing.value = true;
  try {
    testResult.value = await testOrigin(props.tunnelId, mapping.value);
  } catch (error) {
    testResult.value = { ok: false, message: error.message };
  } finally {
    testing.value = false;
  }
}

// A result says nothing about another address.
watch(() => mapping.value.service, () => {
  testResult.value = null;
});

const hostnameInput = useTemplateRef("hostnameInput");
onMounted(() => {
  if (!props.autofocus) return;
  hostnameInput.value.focus({ preventScroll: true });
  hostnameInput.value.scrollIntoView({ block: "center", behavior: "smooth" });
});
</script>

<style scoped>
.mapping-row { display: grid; gap: 8px; padding: 14px 16px 16px; }
.mapping-row.invalid { border-color: var(--danger); }
.mapping-head { display: flex; align-items: center; gap: 8px; }
.mapping-label { font-size: 12px; font-weight: 600; color: var(--text-2); }
.mapping-badge {
  flex-shrink: 0;
  display: grid;
  place-items: center;
  width: 20px;
  height: 20px;
  border: 1px solid transparent;
  border-radius: 50%;
  background: var(--card-2);
  color: var(--text-2);
  font-size: 11px;
  font-weight: 700;
}
.mapping-badge.outlined { border-color: var(--border); }
.open-link { display: inline-flex; align-items: center; gap: 2px; margin-left: auto; font-size: 12.5px; font-weight: 600; }
.open-link:hover { text-decoration: none; }

.input-group {
  display: flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
  padding-left: 10px;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--input-bg);
  overflow: hidden;
  transition: border-color var(--motion-fast) var(--motion-ease), box-shadow var(--motion-fast) var(--motion-ease);
}
.input-group.with-scheme { gap: 0; padding-left: 0; }
.input-group:focus-within { border-color: var(--accent); box-shadow: 0 0 0 3px var(--accent-soft); }
.input-group-icon { flex-shrink: 0; font-size: 13px; color: var(--text-3); }
.bare-input {
  flex: 1;
  min-width: 0;
  padding: 9px 10px 9px 0;
  border: none;
  outline: none;
  background: transparent;
  color: var(--text);
  font-size: 13px;
}
.bare-input::placeholder { color: var(--text-3); }
.scheme-button, .scheme-other {
  flex-shrink: 0;
  align-self: stretch;
  padding: 0 10px;
  border: none;
  background: transparent;
  color: var(--text-2);
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}
.scheme-button { border-right: 1px solid var(--border); }
.scheme-button.active { background: var(--accent-soft); color: var(--accent); }
.scheme-other { border-left: 1px solid var(--border); }
.scheme-other:hover { color: var(--accent); }
.scheme-button:focus-visible, .scheme-other:focus-visible { outline-offset: -3px; }
.scheme-separator { flex-shrink: 0; padding: 0 4px 0 8px; font-size: 12px; color: var(--text-3); }

.mapping-tail { display: flex; align-items: center; gap: 8px; margin-top: 2px; }
.path-group { flex: 1; }
.mapping-actions { display: flex; gap: 6px; }
.icon-button.marked { position: relative; color: var(--accent); }
.icon-button.marked::after {
  content: "";
  position: absolute;
  top: 3px;
  right: 3px;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--accent);
}

.mapping-note { display: flex; align-items: flex-start; gap: 6px; margin: 0; font-size: 12.5px; line-height: 1.5; overflow-wrap: anywhere; }
.mapping-note .el-icon { flex-shrink: 0; margin-top: 2px; font-size: 14px; }
.mapping-note.ok { color: var(--success); }
.mapping-note.warn { color: var(--warning); }
.mapping-note.err { color: var(--danger); }

.advanced-options {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(190px, 1fr));
  gap: 12px;
  margin-top: 4px;
  padding-top: 14px;
  border-top: 1px solid var(--border);
}
.advanced-switch { display: flex; gap: 10px; cursor: pointer; }
.advanced-switch input { flex-shrink: 0; width: 18px; height: 18px; margin: 1px 0 0; accent-color: var(--accent); cursor: pointer; }
.advanced-title { display: block; font-size: 13px; font-weight: 500; }
.advanced-description { display: block; margin-top: 2px; font-size: 12px; color: var(--text-2); overflow-wrap: anywhere; }
.advanced-others { grid-column: 1 / -1; margin: 0; font-size: 12.5px; color: var(--text-2); }

@media (max-width: 760px) {
  .mapping-row { padding: 14px; border-radius: 16px; }
  .bare-input { padding: 10px 10px 10px 0; }
  /* Next to three buttons the port would be cut off, so the address gets its own line. */
  .with-scheme { flex-wrap: wrap; }
  .with-scheme .scheme-button, .with-scheme .scheme-other { flex: 1; height: 40px; font-size: 13px; }
  .with-scheme .scheme-other { border-left: none; }
  .with-scheme .scheme-separator { display: none; }
  .with-scheme .bare-input { order: 1; flex-basis: 100%; padding-left: 12px; border-top: 1px solid var(--border); }
  .mapping-tail { flex-wrap: wrap; }
  .path-group { flex-basis: 100%; }
  .mapping-actions { margin-left: auto; }
}
</style>
