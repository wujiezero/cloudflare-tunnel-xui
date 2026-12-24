import { onScopeDispose, readonly, shallowRef } from "vue";

const now = shallowRef(Date.now());
let users = 0;
let timer = null;

/** The current time as a ref, for "5 分钟前" and countdowns. One clock serves everybody. */
export function useNow() {
  now.value = Date.now();
  users += 1;
  timer ??= setInterval(() => { now.value = Date.now(); }, 1000);
  onScopeDispose(() => {
    users -= 1;
    if (!users) {
      clearInterval(timer);
      timer = null;
    }
  });
  return readonly(now);
}
