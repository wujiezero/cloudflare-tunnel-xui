import { computed, ref, shallowRef, watch } from "vue";
import { checkMappings, cleanMappings, normalizeMapping, serializeMappings } from "../utils/mappings.js";

let lastKey = 0;

function toRow(mapping, key) {
  lastKey += 1;
  return { ...normalizeMapping(mapping), key: key ?? lastKey };
}

/**
 * An editable copy of a tunnel's routes. The tunnel itself only changes when the
 * routes are saved, so closing the editor needs no undo, and the list keeps
 * showing what is really in effect.
 *
 * @param {import("vue").Ref<object|null>} tunnel
 */
export function useRouteDraft(tunnel) {
  const rows = ref([]); // routes plus a `key` that stays with the row
  const baseline = shallowRef(serializeMappings([]));
  /** Somebody else saved other routes while this copy was being edited. */
  const conflicting = shallowRef(false);

  const dirty = computed(() => serializeMappings(rows.value) !== baseline.value);
  const problems = computed(() => checkMappings(rows.value));
  const isValid = computed(() => problems.value.every((problem) => !problem.error));

  /** Starts over from `mappings`; rows that were there before keep their identity. */
  function load(mappings = [], keys = []) {
    rows.value = mappings.map((mapping, index) => toRow(mapping, keys[index]));
    baseline.value = serializeMappings(mappings);
    conflicting.value = false;
  }

  function reload() {
    load(tunnel.value?.configuration?.mappings);
  }

  function add() {
    const row = toRow({ service: "http://" });
    rows.value.push(row);
    return row.key;
  }

  function remove(index) {
    return rows.value.splice(index, 1)[0];
  }

  function insert(index, row) {
    rows.value.splice(index, 0, row);
  }

  function move(from, to) {
    insert(to, remove(from));
  }

  /** The routes to save, and a function to call with what the server made of them. */
  function prepareSave() {
    const kept = rows.value.filter((row) => cleanMappings([row]).length);
    return {
      mappings: cleanMappings(kept),
      onSaved: (saved) => load(saved, kept.map((row) => row.key))
    };
  }

  // The list is refreshed in the background, also while the editor is open.
  watch(
    () => tunnel.value?.configuration,
    (configuration) => {
      if (!configuration || configuration.error || serializeMappings(configuration.mappings) === baseline.value) {
        return;
      }
      if (dirty.value) {
        conflicting.value = true;
      } else {
        reload();
      }
    }
  );

  return { rows, dirty, problems, isValid, conflicting, reload, add, remove, insert, move, prepareSave };
}
