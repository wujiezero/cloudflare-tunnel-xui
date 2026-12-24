import { createApp } from "vue";
import App from "./App.vue";
import { useToast } from "./composables/useToast.js";
import elementPlus from "./elementPlus.js";
import router from "./router/index.js";
import "./styles/global.css"; // after Element Plus, whose look it changes

export function mountApp(selector) {
  const app = createApp(App);
  app.use(elementPlus);
  app.use(router);
  app.mount(selector);

  // From here on a failing click handler must not take the whole page down.
  // Errors before this point propagate to the caller, which has a blank page to explain.
  app.config.errorHandler = (error, _instance, info) => {
    console.error("[Vue error]", info, error);
    useToast().pushToast(`页面出现错误：${error?.message || error}`, "danger");
  };
}
