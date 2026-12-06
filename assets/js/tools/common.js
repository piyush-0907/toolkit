/* Shared pieces for working tools: errors, downloads and the result panel. */
class UserError extends Error {}               // a message that is safe and useful to show to the visitor
window.ToolRegistry = window.ToolRegistry || {}; // slug -> async handler(ctx)

const esc = s => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

function saveBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

const Result = (() => {
  let box, orig, dl, copy, urls = [];

  const init = () => {
    box = document.getElementById("result-text");
    if (!box) return;
    orig = { html: box.innerHTML, cls: box.className };
    dl = document.getElementById("dl-all");
    copy = document.getElementById("copy-btn");
    if (copy) copy.hidden = true;   // file results are downloaded, not copied
  };
  const set = (cls, html) => { box.className = cls; box.innerHTML = html; };
  const resetDownload = () => { dl.disabled = true; dl.onclick = null; dl.innerHTML = Icons.get("download", 16) + "Download"; };
  const revoke = () => { urls.forEach(u => URL.revokeObjectURL(u)); urls = []; };

  const clear = () => { revoke(); set(orig.cls, orig.html); resetDownload(); };

  const progress = text => {
    resetDownload();
    set("result__status", `<span class="spinner" aria-hidden="true"></span><span>${esc(text)}</span>`);
  };

  const error = e => {
    const expected = e instanceof UserError || e instanceof LoadError;
    if (!expected) console.error(e);   // only unexpected problems are logged
    const msg = expected ? e.message
      : "Something went wrong while processing this file. It may be damaged or use features this tool can't handle.";
    resetDownload();
    set("result__status result__status--error", `<span role="alert">${esc(msg)}</span>`);
  };

  // out: { summary, files: [{name, blob}], notes: [string], zipName }
  const show = ({ summary, files = [], notes = [], zipName = "toolkit-files.zip" }) => {
    revoke();
    const rows = files.map(f => {
      const url = URL.createObjectURL(f.blob); urls.push(url);
      return `<div class="out-row"><span class="out-row__name">${esc(f.name)}</span><span class="out-row__size">${UI.size(f.blob.size)}</span>
        <a class="btn btn--secondary" href="${url}" download="${esc(f.name)}">Download</a></div>`;
    }).join("");
    set("result__list", `${summary ? `<p class="out-summary">${esc(summary)}</p>` : ""}${rows}${notes.map(n => `<p class="out-note">${esc(n)}</p>`).join("")}`);

    resetDownload();
    if (files.length === 1) {
      dl.disabled = false;
      dl.onclick = () => saveBlob(files[0].blob, files[0].name);
    } else if (files.length > 1) {
      dl.disabled = false;
      dl.innerHTML = Icons.get("download", 16) + "Download all (ZIP)";
      dl.onclick = async () => {
        try {
          const JSZip = await Loader.jszip();
          const zip = new JSZip();
          files.forEach(f => zip.file(f.name, f.blob));
          saveBlob(await zip.generateAsync({ type: "blob" }), zipName);
        } catch (e) { error(e); }
      };
    }
  };

  return { init, clear, progress, error, show };
})();
