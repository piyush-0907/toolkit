/* Shared UI behaviour: theme, toast, dropdown, tabs, copy, dropzone */
const UI = (() => {
  /* ---- Theme: saved choice wins, otherwise follow the OS ---- */
  const KEY = "toolkit:theme";
  const read = () => { try { return localStorage.getItem(KEY); } catch { return null; } };
  const systemDark = () => matchMedia("(prefers-color-scheme: dark)").matches;
  const applyTheme = t => document.documentElement.setAttribute("data-theme", t);
  applyTheme(read() || (systemDark() ? "dark" : "light"));

  function initThemeToggle() {
    document.querySelectorAll("[data-theme-toggle]").forEach(btn => {
      const sync = () => {
        const dark = document.documentElement.dataset.theme === "dark";
        btn.innerHTML = Icons.get(dark ? "sun" : "moon", 18);
        btn.setAttribute("aria-label", dark ? "Switch to light mode" : "Switch to dark mode");
      };
      sync();
      btn.addEventListener("click", () => {
        const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
        applyTheme(next);
        try { localStorage.setItem(KEY, next); } catch {}
        sync();
      });
    });
  }

  /* ---- Toast ---- */
  function toast(message, ms = 2800) {
    let host = document.querySelector(".toasts");
    if (!host) {
      host = document.createElement("div");
      host.className = "toasts";
      host.setAttribute("role", "status");
      host.setAttribute("aria-live", "polite");
      document.body.appendChild(host);
    }
    const el = document.createElement("div");
    el.className = "toast";
    el.textContent = message;
    host.appendChild(el);
    setTimeout(() => { el.classList.add("is-leaving"); setTimeout(() => el.remove(), 250); }, ms);
  }

  /* ---- Dropdown: <div class="dropdown"><button aria-expanded> + .dropdown__menu ---- */
  function initDropdowns() {
    document.querySelectorAll(".dropdown").forEach(dd => {
      const trigger = dd.querySelector("[aria-haspopup]");
      const items = () => [...dd.querySelectorAll(".dropdown__item")];
      const set = open => { dd.classList.toggle("is-open", open); trigger.setAttribute("aria-expanded", open); };
      trigger.addEventListener("click", e => { e.stopPropagation(); set(!dd.classList.contains("is-open")); });
      // Keyboard: Down opens and focuses the first item; arrows move; Escape closes and returns focus
      dd.addEventListener("keydown", e => {
        const list = items(), i = list.indexOf(document.activeElement);
        if (e.key === "Escape") { set(false); trigger.focus(); }
        else if (e.key === "ArrowDown") { e.preventDefault(); set(true); (list[i + 1] || list[0]).focus(); }
        else if (e.key === "ArrowUp" && i >= 0) { e.preventDefault(); (list[i - 1] || list[list.length - 1]).focus(); }
        else if (e.key === "Home" && i >= 0) { e.preventDefault(); list[0].focus(); }
        else if (e.key === "End" && i >= 0) { e.preventDefault(); list[list.length - 1].focus(); }
      });
      dd.addEventListener("focusout", e => { if (!dd.contains(e.relatedTarget)) set(false); });
      document.addEventListener("click", e => { if (!dd.contains(e.target)) set(false); });
    });
  }

  /* ---- Tabs: [data-tabs] > [role=tablist] button[role=tab][aria-controls] ---- */
  function initTabs() {
    document.querySelectorAll("[data-tabs]").forEach(root => {
      const tabs = [...root.querySelectorAll('[role="tab"]')];
      const select = tab => tabs.forEach(t => {
        const on = t === tab;
        t.setAttribute("aria-selected", on);
        t.tabIndex = on ? 0 : -1;
        root.querySelector("#" + t.getAttribute("aria-controls")).hidden = !on;
      });
      tabs.forEach((t, i) => {
        t.addEventListener("click", () => select(t));
        t.addEventListener("keydown", e => {
          const dir = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
          if (!dir) return;
          const n = tabs[(i + dir + tabs.length) % tabs.length];
          n.focus(); select(n);
        });
      });
    });
  }

  /* ---- Copy buttons: <button data-copy="#selector"> ---- */
  function initCopy() {
    document.addEventListener("click", async e => {
      const btn = e.target.closest("[data-copy]");
      if (!btn) return;
      const src = document.querySelector(btn.dataset.copy);
      try { await navigator.clipboard.writeText(src.value ?? src.textContent); toast("Copied to clipboard"); }
      catch { toast("Copy failed. Select the text and copy it manually."); }
    });
  }

  /* ---- Dropzone: preview only, nothing is uploaded or processed ---- */
  const size = b => b < 1024 ? b + " B" : b < 1048576 ? (b / 1024).toFixed(1) + " KB" : (b / 1048576).toFixed(1) + " MB";

  /* ---- Dropzone: keeps the chosen files on zone.__files so tools can use them ---- */
  function initDropzones() {
    document.querySelectorAll("[data-dropzone]").forEach(zone => {
      const input = zone.querySelector("input[type=file]");
      const list = document.querySelector(zone.dataset.dropzone);
      const multi = input.multiple;
      const accepts = input.accept.split(",").map(t => t.trim().toLowerCase()).filter(Boolean);
      const allowed = f => !accepts.length || accepts.some(a =>
        a.startsWith(".") ? f.name.toLowerCase().endsWith(a) : a.endsWith("/*") ? f.type.startsWith(a.slice(0, -1)) : f.type === a);
      zone.__files = [];

      const btn = (act, i, label, html) => {
        const b = document.createElement("button");
        b.type = "button"; b.className = "btn btn--ghost btn--icon"; b.dataset.act = act; b.dataset.i = i;
        b.setAttribute("aria-label", label); b.innerHTML = html;
        return b;
      };
      const render = () => {
        list.replaceChildren();
        zone.__files.forEach((f, i) => {
          const row = document.createElement("div");
          row.className = "file-item";
          row.insertAdjacentHTML("afterbegin", Icons.get("file", 18));
          const name = document.createElement("span"); name.className = "file-item__name"; name.textContent = f.name;
          const sz = document.createElement("span"); sz.className = "file-item__size"; sz.textContent = size(f.size);
          row.append(name, sz);
          if (multi && zone.__files.length > 1) {
            if (i > 0) row.append(btn("up", i, "Move " + f.name + " up", '<span style="display:inline-grid;transform:rotate(180deg)">' + Icons.get("chevron", 16) + "</span>"));
            if (i < zone.__files.length - 1) row.append(btn("down", i, "Move " + f.name + " down", Icons.get("chevron", 16)));
          }
          row.append(btn("remove", i, "Remove " + f.name, Icons.get("close", 16)));
          list.appendChild(row);
        });
      };
      const changed = () => { render(); zone.dispatchEvent(new CustomEvent("files-changed")); };

      const add = incoming => {
        const all = [...incoming], good = all.filter(allowed);
        if (good.length < all.length) toast(all.length - good.length + " file(s) skipped: unsupported type");
        if (!good.length) return;
        zone.__files = multi ? [...zone.__files, ...good] : [good[0]];
        changed();
        toast(good.length + (good.length > 1 ? " files" : " file") + " added" + (document.body.dataset.live ? "" : " (preview only)"));
      };
      zone.__clear = () => { zone.__files = []; input.value = ""; changed(); };

      list.addEventListener("click", e => {
        const b = e.target.closest("[data-act]");
        if (!b) return;
        const i = +b.dataset.i, f = zone.__files;
        if (b.dataset.act === "remove") f.splice(i, 1);
        else { const j = b.dataset.act === "up" ? i - 1 : i + 1; [f[i], f[j]] = [f[j], f[i]]; }
        changed();
      });
      zone.addEventListener("click", () => input.click());
      zone.addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); input.click(); } });
      input.addEventListener("click", e => e.stopPropagation());
      input.addEventListener("change", () => { add(input.files); input.value = ""; });
      ["dragenter", "dragover"].forEach(ev => zone.addEventListener(ev, e => { e.preventDefault(); zone.classList.add("is-over"); }));
      ["dragleave", "drop"].forEach(ev => zone.addEventListener(ev, e => { e.preventDefault(); zone.classList.remove("is-over"); }));
      zone.addEventListener("drop", e => add(e.dataTransfer.files));
    });
  }

  function init() {
    Icons.hydrate();
    initThemeToggle(); initDropdowns(); initTabs(); initCopy(); initDropzones();
  }
  return { init, toast, size };
})();
document.addEventListener("DOMContentLoaded", UI.init);
