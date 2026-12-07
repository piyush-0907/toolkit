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

/* Preview window for results: PDFs are drawn page by page (only pages near the screen), images are shown directly. */
const Preview = (() => {
  let overlay, opener, pdfDoc, task, observer, imgUrl;

  const close = () => {
    if (!overlay) return;
    try { if (observer) observer.disconnect(); if (task) task.destroy(); } catch (_) { /* cleanup is best effort; always close */ }
    if (imgUrl) URL.revokeObjectURL(imgUrl);
    overlay.remove(); overlay = pdfDoc = task = observer = imgUrl = null;
    document.body.style.overflow = "";
    document.removeEventListener("keydown", onKey);
    if (opener) opener.focus();
  };
  const onKey = e => {
    if (e.key === "Escape") return close();
    if (e.key !== "Tab") return;
    const f = [...overlay.querySelectorAll("button, a[href]")];
    const first = f[0], last = f[f.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  };

  async function renderPdf(file, body, meta) {
    const lib = await Loader.pdfjs();
    task = lib.getDocument({ data: new Uint8Array(await file.blob.arrayBuffer()) });
    pdfDoc = await task.promise;
    const n = pdfDoc.numPages;
    meta.textContent = `${n} ${n === 1 ? "page" : "pages"} · ${UI.size(file.blob.size)}`;
    const first = (await pdfDoc.getPage(1)).getViewport({ scale: 1 });
    body.replaceChildren();
    observer = new IntersectionObserver(entries => entries.forEach(async en => {
      if (!en.isIntersecting) return;
      observer.unobserve(en.target);
      const holder = en.target, doc = pdfDoc;
      try {
        const page = await doc.getPage(+holder.dataset.page);
        const base = page.getViewport({ scale: 1 });
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        let vp = page.getViewport({ scale: (holder.clientWidth * dpr) / base.width });
        if (vp.width * vp.height > 16e6) vp = page.getViewport({ scale: vp.width ? Math.sqrt(16e6 / (base.width * base.height)) : 1 });
        const canvas = document.createElement("canvas");
        canvas.width = Math.round(vp.width); canvas.height = Math.round(vp.height);
        const c = canvas.getContext("2d");
        c.fillStyle = "#fff"; c.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvasContext: c, viewport: vp, canvas }).promise;
        if (pdfDoc !== doc) return;               // closed while drawing
        holder.style.aspectRatio = `${base.width} / ${base.height}`;
        holder.setAttribute("role", "img");
        holder.setAttribute("aria-label", `Page ${holder.dataset.page} of ${n}`);
        holder.replaceChildren(canvas);
      } catch (_) { holder.textContent = "This page couldn't be shown."; }
    }), { root: body, rootMargin: "800px 0px" });
    for (let i = 1; i <= n; i++) {
      const h = document.createElement("div");
      h.className = "preview-page"; h.dataset.page = i;
      h.style.aspectRatio = `${first.width} / ${first.height}`;
      h.textContent = `Page ${i}`;
      body.appendChild(h); observer.observe(h);
    }
  }

  async function open(file, trigger) {
    close();
    opener = trigger || document.activeElement;
    const isPdf = /\.pdf$/i.test(file.name);
    overlay = document.createElement("div");
    overlay.className = "modal";
    overlay.innerHTML = `<div class="modal__panel" role="dialog" aria-modal="true" aria-labelledby="pv-title">
      <div class="modal__head"><div class="modal__title"><h2 id="pv-title">${esc(file.name)}</h2><p id="pv-meta">${UI.size(file.blob.size)}</p></div>
        <button class="btn btn--secondary" type="button" id="pv-dl">${Icons.get("download", 16)}Download</button>
        <button class="btn btn--ghost btn--icon" type="button" id="pv-close" aria-label="Close preview">${Icons.get("close", 18)}</button></div>
      <div class="modal__body" id="pv-body"><div class="result__status"><span class="spinner" aria-hidden="true"></span><span>Loading preview…</span></div></div></div>`;
    document.body.appendChild(overlay);
    document.body.style.overflow = "hidden";
    document.addEventListener("keydown", onKey);
    overlay.addEventListener("click", e => { if (e.target === overlay) close(); });
    overlay.querySelector("#pv-close").addEventListener("click", close);
    overlay.querySelector("#pv-dl").addEventListener("click", () => saveBlob(file.blob, file.name));
    overlay.querySelector("#pv-close").focus();

    const body = overlay.querySelector("#pv-body"), meta = overlay.querySelector("#pv-meta");
    try {
      if (isPdf) await renderPdf(file, body, meta);
      else {
        imgUrl = URL.createObjectURL(file.blob);
        body.innerHTML = `<img class="preview-img" src="${imgUrl}" alt="Preview of ${esc(file.name)}">`;
      }
    } catch (e) {
      const msg = e instanceof LoadError ? e.message : "This file couldn't be previewed. You can still download it.";
      if (overlay) body.innerHTML = `<div class="result__status result__status--error"><span role="alert">${esc(msg)}</span></div>`;
    }
  }
  return { open, close };
})();

const Result = (() => {
  let box, orig, dl, copy, urls = [], shown = [];

  const init = () => {
    box = document.getElementById("result-text");
    if (!box) return;
    orig = { html: box.innerHTML, cls: box.className };
    dl = document.getElementById("dl-all");
    copy = document.getElementById("copy-btn");
    if (copy) copy.hidden = true;   // file results are downloaded, not copied
    box.addEventListener("click", e => {
      const b = e.target.closest("[data-preview]");
      if (b) Preview.open(shown[+b.dataset.preview], b);
    });
  };
  const set = (cls, html) => { box.className = cls; box.innerHTML = html; };
  const resetDownload = () => { dl.disabled = true; dl.onclick = null; dl.innerHTML = Icons.get("download", 16) + "Download"; };
  const revoke = () => { urls.forEach(u => URL.revokeObjectURL(u)); urls = []; };

  const clear = () => { revoke(); shown = []; set(orig.cls, orig.html); resetDownload(); };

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
    shown = files;
    const rows = files.map((f, i) => {
      const url = URL.createObjectURL(f.blob); urls.push(url);
      return `<div class="out-row"><span class="out-row__name">${esc(f.name)}</span><span class="out-row__size">${UI.size(f.blob.size)}</span>
        <button class="btn btn--ghost" type="button" data-preview="${i}">Preview</button>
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
