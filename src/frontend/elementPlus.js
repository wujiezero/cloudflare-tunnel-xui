// The parts of Element Plus this app uses. Importing them one by one keeps the
// other eighty components and three hundred icons out of the download.
import {
  ElButton, ElCheckbox, ElDialog, ElDrawer, ElDropdown, ElDropdownItem, ElDropdownMenu, ElIcon, ElInput, ElTag
} from "element-plus";
import "element-plus/es/components/button/style/css";
import "element-plus/es/components/checkbox/style/css";
import "element-plus/es/components/dialog/style/css";
import "element-plus/es/components/drawer/style/css";
import "element-plus/es/components/dropdown/style/css";
import "element-plus/es/components/dropdown-item/style/css";
import "element-plus/es/components/dropdown-menu/style/css";
import "element-plus/es/components/icon/style/css";
import "element-plus/es/components/input/style/css";
import "element-plus/es/components/message-box/style/css";
import "element-plus/es/components/tag/style/css";

const components = [
  ElButton, ElCheckbox, ElDialog, ElDrawer, ElDropdown, ElDropdownItem, ElDropdownMenu, ElIcon, ElInput, ElTag
];

export default {
  install(app) {
    for (const component of components) {
      app.component(component.name, component);
    }
  }
};
