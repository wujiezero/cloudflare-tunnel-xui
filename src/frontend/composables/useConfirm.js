import { ElMessageBox } from "element-plus";

/** Asks before something is done. Resolves to whether the user agreed. */
export async function confirmAction({ title, message, confirmText, cancelText = "取消", danger = false }) {
  try {
    await ElMessageBox.confirm(message, title, {
      confirmButtonText: confirmText,
      cancelButtonText: cancelText,
      confirmButtonType: danger ? "danger" : "primary",
      type: "warning",
      customClass: "panel-confirm"
    });
    return true;
  } catch (_) {
    return false;
  }
}
