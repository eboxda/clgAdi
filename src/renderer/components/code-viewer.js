// Local Monaco Editor wrapper with automatic read-only fallback viewer.
// Clearly distinguishes local inspection from editing any remote website.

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
      // Configure web worker base path strictly to local 'self' assets.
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
 * Creates a reusable source code viewer panel powered by local Monaco Editor (read-only by default).
 * @param {HTMLElement} host
 * @param {{ onCopy: (text: string) => void, onSave: (content: string, filename: string) => void }} callbacks
 */
export function createCodeViewer(host, { onCopy, onSave }) {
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
  badgeEl.title = "Inspecting local copy; changes never alter the remote website.";

  const actions = document.createElement("div");
  actions.className = "code-viewer-actions";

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

  actions.append(wrapBtn, findBtn, selectAllBtn, copyBtn, saveBtn);
  bar.append(labelEl, badgeEl, actions);

  const stage = document.createElement("div");
  stage.className = "code-viewer-stage";

  const fallbackPre = document.createElement("pre");
  fallbackPre.className = "code-fallback wrap";
  const fallbackCode = document.createElement("code");
  fallbackPre.appendChild(fallbackCode);
  stage.appendChild(fallbackPre);

  root.append(bar, stage);
  host.appendChild(root);

  let editor = null;
  let wordWrap = true;
  let currentText = "";
  let currentLang = "html";
  let currentFilename = "source.html";

  loadMonaco().then(monaco => {
    if (!monaco || !stage.isConnected) return;
    fallbackPre.hidden = true;
    const editorContainer = document.createElement("div");
    editorContainer.className = "monaco-host";
    stage.appendChild(editorContainer);

    editor = monaco.editor.create(editorContainer, {
      value: currentText,
      language: currentLang,
      theme: "vs-dark",
      readOnly: true,
      automaticLayout: true,
      wordWrap: wordWrap ? "on" : "off",
      minimap: { enabled: false },
      fontSize: 12,
      lineNumbers: "on",
      scrollBeyondLastLine: false,
      renderLineHighlight: "line",
      tabSize: 2
    });
  });

  function setValue({ text = "", language = "plaintext", label = "", filename = "source.txt", badge = "READ-ONLY · Local Snapshot" } = {}) {
    currentText = String(text || "");
    currentLang = language;
    currentFilename = filename || "source.txt";
    labelEl.textContent = label || currentFilename;
    badgeEl.textContent = badge;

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
      fallbackCode.textContent = currentText || "(empty)";
    }
  }

  function getValue() {
    return currentText;
  }

  function relayout() {
    if (editor) editor.layout();
  }

  wrapBtn.addEventListener("click", () => {
    wordWrap = !wordWrap;
    wrapBtn.classList.toggle("active", wordWrap);
    fallbackPre.classList.toggle("wrap", wordWrap);
    if (editor) editor.updateOptions({ wordWrap: wordWrap ? "on" : "off" });
  });

  findBtn.addEventListener("click", () => {
    if (editor) {
      editor.trigger("toolbar", "actions.find");
    }
  });

  selectAllBtn.addEventListener("click", () => {
    if (editor) {
      const model = editor.getModel();
      if (model) {
        editor.setSelection(model.getFullModelRange());
        editor.focus();
      }
    } else {
      const range = document.createRange();
      range.selectNodeContents(fallbackCode);
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
    }
  });

  copyBtn.addEventListener("click", () => onCopy(currentText));
  saveBtn.addEventListener("click", () => onSave(currentText, currentFilename));

  return { setValue, getValue, relayout };
}
