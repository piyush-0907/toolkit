/* Tool page behaviour.
   Tools with a handler in window.ToolRegistry really run (in the browser). The others stay as interface previews. */
(() => {
  const body = document.body, mode = body.dataset.mode, slug = body.dataset.tool;
  Store.addRecentTool(slug);

  const $ = id => document.getElementById(id);
  const zone = document.querySelector("[data-dropzone]");
  const handler = (window.ToolRegistry || {})[slug];
  const hint = { file: "Add a file first.", text: "Add some text first.", text2: "Add some text to compare first." };

  const hasInput = () => {
    if (mode === "file") return zone.__files.length > 0;
    if (mode === "text") return $("main-input").value.trim() !== "";
    if (mode === "text2") return $("main-input0").value.trim() !== "" || $("main-input1").value.trim() !== "";
    return true;
  };
  const value = i => { const el = $("s" + i); return el.type === "checkbox" ? el.checked : el.value; };

  if (handler) Result.init();

  // Show a setting only while another setting has a given value
  const syncShowIf = () => document.querySelectorAll("[data-show-if]").forEach(el => {
    const [id, val] = el.dataset.showIf.split("=");
    el.hidden = $(id).value !== val;
  });
  document.querySelectorAll("[data-show-if]").forEach(el => $(el.dataset.showIf.split("=")[0]).addEventListener("change", syncShowIf));
  syncShowIf();

  $("run-btn").addEventListener("click", async () => {
    if (!hasInput()) return UI.toast(hint[mode]);

    if (handler) {                       // real processing
      const btn = $("run-btn"), label = btn.textContent;
      btn.disabled = true; btn.textContent = "Working…";
      try { Result.show(await handler({ files: zone ? zone.__files : [], value, progress: Result.progress })); }
      catch (e) { Result.error(e); }
      finally { btn.disabled = false; btn.textContent = label; }
      return;
    }

    UI.toast("Preview only. This tool doesn't process anything yet.");   // interface preview
    const note = document.querySelector(".result__note");
    note.classList.add("is-flash");
    setTimeout(() => note.classList.remove("is-flash"), 1200);
  });

  $("reset-btn").addEventListener("click", () => {
    const ws = document.querySelector(".workspace");
    ws.querySelectorAll("input:not([type=file]):not([type=checkbox]), textarea:not([readonly])").forEach(el => { el.value = el.defaultValue; });
    ws.querySelectorAll("input[type=checkbox]").forEach(el => { el.checked = el.defaultChecked; });
    ws.querySelectorAll("select").forEach(el => { el.selectedIndex = Math.max(0, [...el.options].findIndex(o => o.defaultSelected)); });
    syncShowIf();
    if (zone) zone.__clear();
    if (handler) Result.clear();
  });
})();
