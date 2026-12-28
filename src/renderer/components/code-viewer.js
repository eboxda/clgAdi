// Local Monaco Editor wrapper supporting both Read-Only inspection and Live Preview Editing.
// Live edits modify ONLY the in-memory page rendered in this Chromium tab—never the remote server.

let monacoPromise = null;

function loadMonaco() {
  if (window.monaco && window.monaco.editor) {
    return Promise.resolve(window.monaco);
  }
  if (monacoPromise) return monacoPromise;

  monacoPromise = new Promise(resolve => {
    const amdRequire = window.require;
    if (typeof amdRequire !== "function" || typeof amdRequire.config !== "function") {
      resolve(null);
      return;
    }

    try {
      const baseUrl = new URL("./vendor/monaco/vs", window.location.href).toString();
      window.MonacoEnvironment = {
        getWorkerUrl() {
          return `${baseUrl}/base/worker/workerMain.js`;
        }
      };

      amdRequire.config({ paths: { vs: baseUrl } });
      amdRequire(["vs/editor/editor.main"], () => {
        resolve(window.monaco || null);
      }, () => {
        resolve(null);
      });
    } catch {
      resolve(null);
    }
  });

  return monacoPromise;
}

/**
 * Creates a reusable source code viewer/editor panel powered by local Monaco Editor.
 * @param {HTMLElement} host
 * @param {{ onCopy: (text: string) => void, onSave: (content: string, filename: string) => void, allowEdit?: boolean, applyLabel?: string, onApply?: (text: string) => void }} callbacks
 */
export function createCodeViewer(host, {
  onCopy,
  onSave,
  allowEdit = false,
  applyLabel = "Apply Live",
  onApply = null
}) {
  const root = document.createElement("div");
  root.className = "code-viewer";

  const bar = document.createElement("div");
  bar.className = "code-viewer-bar";

  const labelEl = document.createElement("span");
  labelEl.className = "code-viewer-label";
  labelEl.textContent = "No source selected";

  const badgeEl = document.createElement("span");
  badgeEl.className = "readonly-badge";
  badgeEl.textContent = "READ-ONLY · Local Snapshot";
  badgeEl.title = "Inspecting local copy; changes never alter the remote server.";

  const actions = document.createElement("div");
  actions.className = "code-viewer-actions";

  const editToggleBtn = document.createElement("button");
  editToggleBtn.type = "button";
  editToggleBtn.className = "btn-mini";
  editToggleBtn.textContent = "Edit Live";
  editToggleBtn.hidden = !allowEdit;

  const applyBtn = document.createElement("button");
  applyBtn.type = "button";
  applyBtn.className = "btn-mini btn-apply";
  applyBtn.textContent = applyLabel;
  applyBtn.hidden = !allowEdit || !onApply;

  const wrapBtn = document.createElement("button");
  wrapBtn.type = "button";
  wrapBtn.className = "btn-mini active";
  wrapBtn.textContent = "Wrap";

  const findBtn = document.createElement("button");
  findBtn.type = "button";
  findBtn.className = "btn-mini";
  findBtn.textContent = "Find";

  const selectAllBtn = document.createElement("button");
  selectAllBtn.type = "button";
  selectAllBtn.className = "btn-mini";
  selectAllBtn.textContent = "Select All";

  const copyBtn = document.createElement("button");
  copyBtn.type = "button";
  copyBtn.className = "btn-mini";
  copyBtn.textContent = "Copy";

  const saveBtn = document.createElement("button");
  saveBtn.type = "button";
  saveBtn.className = "btn-mini";
  saveBtn.textContent = "Save";

  actions.append(editToggleBtn, applyBtn, wrapBtn, findBtn, selectAllBtn, copyBtn, saveBtn);
  bar.append(labelEl, badgeEl, actions);

  const stage = document.createElement("div");
  stage.className = "code-viewer-stage";

  // Editable textarea fallback so live editing works even before Monaco finishes loading.
  const fallbackArea = document.createElement("textarea");
  fallbackArea.className = "code-fallback wrap";
  fallbackArea.spellcheck = false;
  fallbackArea.readOnly = true;
  stage.appendChild(fallbackArea);

  root.append(bar, stage);
  host.appendChild(root);

  let editor = null;
  let wordWrap = true;
  let editable = false;
  let currentText = "";
  let currentLang = "html";
  let currentFilename = "source.html";
  let allowEditRuntime = allowEdit;

  fallbackArea.addEventListener("input", () => {
    currentText = fallbackArea.value;
  });

  function syncEditUi() {
    editToggleBtn.hidden = !allowEditRuntime;
    applyBtn.hidden = !allowEditRuntime || !onApply;
    editToggleBtn.classList.toggle("active", editable);
    editToggleBtn.textContent = editable ? "Editing ON" : "Edit Live";
    fallbackArea.readOnly = !editable;
    if (editor) {
      editor.updateOptions({ readOnly: !editable });
    }
    if (editable) {
      badgeEl.textContent = "LIVE EDIT · Local Tab Only";
      badgeEl.className = "readonly-badge edit-active";
    } else {
      badgeEl.className = "readonly-badge";
    }
  }

  loadMonaco().then(monaco => {
    if (!monaco || !stage.isConnected) return;
    fallbackArea.hidden = true;
    const editorContainer = document.createElement("div");
    editorContainer.className = "monaco-host";
    stage.appendChild(editorContainer);

    editor = monaco.editor.create(editorContainer, {
      value: currentText,
      language: currentLang,
      theme: "vs-dark",
      readOnly: !editable,
      automaticLayout: true,
      wordWrap: wordWrap ? "on" : "off",
      minimap: { enabled: false },
      fontSize: 12,
      lineNumbers: "on",
      scrollBeyondLastLine: false,
      renderLineHighlight: "line",
      tabSize: 2
    });

    editor.onDidChangeModelContent(() => {
      if (editor) currentText = editor.getValue();
    });

    // Quick keyboard shortcut: Ctrl+S inside editor triggers Apply Live when editing is active.
    if (onApply) {
      editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => {
        if (allowEditRuntime && editable) onApply(getValue());
      });
    }
  });

  function setValue({ text = "", language = "plaintext", label = "", filename = "source.txt", badge = "READ-ONLY · Local Snapshot", startEditable = false } = {}) {
    currentText = String(text || "");
    currentLang = language;
    currentFilename = filename || "source.txt";
    labelEl.textContent = label || currentFilename;
    if (typeof startEditable === "boolean" && allowEditRuntime) {
      editable = startEditable;
      syncEditUi();
    } else if (!allowEditRuntime) {
      editable = false;
      syncEditUi();
    }
    if (!editable) {
      badgeEl.textContent = badge;
      badgeEl.className = "readonly-badge";
    }

    if (editor && window.monaco) {
      const model = editor.getModel();
      if (model) {
        if (model.getLanguageId() !== language) {
          window.monaco.editor.setModelLanguage(model, language);
        }
        if (model.getValue() !== currentText) {
          model.setValue(currentText);
        }
      } else {
        editor.setValue(currentText);
      }
      editor.setScrollTop(0);
    } else {
      fallbackArea.value = currentText;
    }
  }

  function getValue() {
    if (editor) return editor.getValue();
    return fallbackArea.value;
  }

  function setEditable(next) {
    if (!allowEditRuntime) return;
    editable = Boolean(next);
    syncEditUi();
  }

  function setAllowEdit(next) {
    allowEditRuntime = Boolean(next);
    if (!allowEditRuntime) editable = false;
    syncEditUi();
  }

  function isEditable() {
    return editable;
  }

  function relayout() {
    if (editor) editor.layout();
  }

  editToggleBtn.addEventListener("click", () => {
    editable = !editable;
    syncEditUi();
    if (!editable) badgeEl.textContent = "READ-ONLY · Local Snapshot";
  });

  applyBtn.addEventListener("click", () => {
    if (onApply) onApply(getValue());
  });

  wrapBtn.addEventListener("click", () => {
    wordWrap = !wordWrap;
    wrapBtn.classList.toggle("active", wordWrap);
    fallbackArea.classList.toggle("wrap", wordWrap);
    if (editor) editor.updateOptions({ wordWrap: wordWrap ? "on" : "off" });
  });

  findBtn.addEventListener("click", () => {
    if (editor) editor.trigger("toolbar", "actions.find");
  });

  selectAllBtn.addEventListener("click", () => {
    if (editor) {
      const model = editor.getModel();
      if (model) {
        editor.setSelection(model.getFullModelRange());
        editor.focus();
      }
    } else {
      fallbackArea.focus();
      fallbackArea.select();
    }
  });

  copyBtn.addEventListener("click", () => onCopy(getValue()));
  saveBtn.addEventListener("click", () => onSave(getValue(), currentFilename));

  return { setValue, getValue, setEditable, setAllowEdit, isEditable, relayout };
}
