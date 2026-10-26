import { reactive } from "vue";

// Shared, reactive view of the device class. CSS handles most responsive
// styling; this is for structural switches (which chrome to render, sheet
// vs. dialog sizes, tooltip suppression on touch screens).
const MOBILE_QUERY = "(max-width: 760px)";
const TOUCH_QUERY = "(hover: none) and (pointer: coarse)";

const state = reactive({
  isMobile: false,
  isTouch: false,
  // True while an editable field has focus on a phone: the bottom tab bar
  // hides so it never floats above the iOS keyboard.
  keyboardOpen: false
});

let initialized = false;

function bindQuery(query, key) {
  const mql = window.matchMedia(query);
  state[key] = mql.matches;
  const onChange = (event) => { state[key] = event.matches; };
  if (mql.addEventListener) mql.addEventListener("change", onChange);
  else mql.addListener(onChange);
}

function isEditable(el) {
  if (!el) return false;
  if (el.isContentEditable) return true;
  if (el.tagName === "TEXTAREA") return true;
  if (el.tagName !== "INPUT") return false;
  return !["checkbox", "radio", "button", "submit", "range", "color", "file"].includes(el.type);
}

function init() {
  if (initialized || typeof window === "undefined" || !window.matchMedia) return;
  initialized = true;
  bindQuery(MOBILE_QUERY, "isMobile");
  bindQuery(TOUCH_QUERY, "isTouch");
  document.addEventListener("focusin", (event) => {
    state.keyboardOpen = state.isTouch && isEditable(event.target) && !event.target.readOnly;
  });
  document.addEventListener("focusout", () => {
    // Defer so focus moving between two fields does not flash the tab bar.
    setTimeout(() => {
      state.keyboardOpen = state.isTouch && isEditable(document.activeElement) && !document.activeElement.readOnly;
    }, 60);
  });
}

export function useViewport() {
  init();
  return { viewport: state };
}
