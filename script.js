(function () {
  "use strict";

  const STORAGE_KEY = "text-wallpaper-positions-v1";
  const OVERLAY_KEY = "text-wallpaper-overlay-v1";
  const FOOTER_STATE_KEY = "text-wallpaper-footer-v1";
  const POLL_INTERVAL_MS = 1500;
  const DEFAULT_FILE = "data.md";
  const DRAG_THRESHOLD = 4; // px

  const els = {
    root: document.getElementById("root"),
    headerTitle: document.getElementById("header-title"),
    dateBox: document.getElementById("date-box"),
    dateLine: document.getElementById("date-line"),
    dayLine: document.getElementById("day-line"),
    grid: document.getElementById("sections-grid"),
    footerBox: document.getElementById("footer-box"),
    footerLabel: document.getElementById("footer-label"),
    footerText: document.getElementById("footer-text"),
    bgImage: document.getElementById("bg-image"),
  };

  const state = {
    headerTitle: "",
    sections: [],
    sectionEls: [],
    sectionKeys: [],
    sectionWidth: 320,
    rotating: [],
    rotateIntervalMin: 10,
    rotateTimer: null,
    currentRotateIdx: -1,
    contentFile: DEFAULT_FILE,
    lastContentText: null,
    everLoaded: false,
    lastResetFlag: null,
    lastRevertFlag: null,
    showFooter: true,
  };

  // ---- storage --------------------------------------------------------

  function loadPositions() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      return raw ? JSON.parse(raw) : {};
    } catch { return {}; }
  }
  function savePositions(map) {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(map)); } catch {}
  }

  // Stable section ID — used as position storage key.
  // For data.md sections: derived from title (stable across reloads).
  // For UI-created sections: random (unique even with duplicate titles).
  function genNewId() {
    return "n:" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  }
  function ensureSectionIds(sections) {
    const seen = new Set();
    sections.forEach((sec, i) => {
      if (sec.visible === undefined) sec.visible = true;
      if (sec.id) { seen.add(sec.id); return; }
      let id = sec.title ? `t:${sec.title}` : `i:${i}`;
      let n = 1;
      while (seen.has(id)) {
        id = sec.title ? `t:${sec.title}#${n}` : `i:${i}#${n}`;
        n++;
      }
      sec.id = id;
      seen.add(id);
    });
  }

  function loadOverlay() {
    try {
      const raw = localStorage.getItem(OVERLAY_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch { return null; }
  }
  function saveOverlay() {
    try {
      localStorage.setItem(OVERLAY_KEY, JSON.stringify({
        header: state.headerTitle,
        sections: state.sections,
        rotating: state.rotating,
      }));
    } catch {}
  }
  function clearOverlay() {
    try { localStorage.removeItem(OVERLAY_KEY); } catch {}
  }

  // Footer state: { lr, tr, hidden } — position ratio + user-hide flag
  function loadFooterState() {
    try {
      const raw = localStorage.getItem(FOOTER_STATE_KEY);
      return raw ? JSON.parse(raw) : {};
    } catch { return {}; }
  }
  function saveFooterState(s) {
    try { localStorage.setItem(FOOTER_STATE_KEY, JSON.stringify(s)); } catch {}
  }

  // ---- parsers --------------------------------------------------------

  function parseMarkdown(text) {
    const out = { header: "", sections: [], rotating: [] };
    let current = null;
    let headerSet = false;
    const ensure = () => {
      if (!current) {
        current = { title: "", blocks: [] };
        out.sections.push(current);
      }
      return current;
    };
    for (const raw of String(text || "").split(/\r?\n/)) {
      const line = raw.trim();
      if (!line || /^-{3,}$/.test(line)) continue;
      if (line.startsWith("##")) {
        current = { title: line.replace(/^#+\s*/, ""), blocks: [] };
        out.sections.push(current);
      } else if (line.startsWith("#")) {
        const title = line.replace(/^#+\s*/, "");
        if (!headerSet) { out.header = title; headerSet = true; }
        else { current = { title, blocks: [] }; out.sections.push(current); }
      } else if (line.startsWith(">")) {
        out.rotating.push(line.replace(/^>+\s*/, ""));
      } else if (/^[-*•]\s+/.test(line)) {
        ensure().blocks.push({ type: "bullet", text: line.replace(/^[-*•]\s+/, "") });
      } else {
        ensure().blocks.push({ type: "text", text: line });
      }
    }
    return out;
  }

  function parseJson(text) {
    let data;
    try { data = JSON.parse(text); } catch { return null; }
    const out = { header: "", sections: [], rotating: [] };
    out.header = String(data.header || data.title || "").trim();
    if (Array.isArray(data.sections)) {
      out.sections = data.sections.map((s) => ({
        id: s && s.id ? String(s.id) : undefined,
        title: String((s && s.title) || "").trim(),
        visible: s && s.visible === false ? false : true,
        blocks: (Array.isArray(s && s.items) ? s.items : [])
          .map((t) => ({ type: "bullet", text: String(t) })),
      }));
    }
    const rot = Array.isArray(data.rotating) ? data.rotating
      : (Array.isArray(data.quotes) ? data.quotes : []);
    out.rotating = rot.map((s) => String(s)).filter(Boolean);
    return out;
  }

  // ---- file loading + polling ----------------------------------------

  function resolveContentUrl(path) {
    if (!path) return DEFAULT_FILE;
    const isAbsolute = /^[a-zA-Z]:[\\/]/.test(path) || path.startsWith("/");
    return isAbsolute ? "file:///" + path.replace(/\\/g, "/") : path;
  }

  async function loadContent() {
    const overlay = loadOverlay();
    if (overlay) {
      applyParsed(overlay);
      state.everLoaded = true;
      return;
    }
    const url = resolveContentUrl(state.contentFile);
    const bust = (url.includes("?") ? "&" : "?") + "_=" + Date.now();
    try {
      const r = await fetch(url + bust, { cache: "no-store" });
      if (!r.ok) return;
      const text = await r.text();
      if (text === state.lastContentText) return;
      state.lastContentText = text;
      const isJson = /\.json($|\?)/i.test(state.contentFile);
      const parsed = isJson ? parseJson(text) : parseMarkdown(text);
      if (!parsed) return;
      applyParsed(parsed);
      state.everLoaded = true;
    } catch {}
  }

  function applyParsed(p) {
    state.headerTitle = p.header || "";
    els.headerTitle.textContent = state.headerTitle;
    state.sections = p.sections || [];
    ensureSectionIds(state.sections);
    renderSections();
    state.rotating = p.rotating || [];
    state.currentRotateIdx = -1;
    showNextRotating(false);
    restartRotateTimer();
    updateEmptyState();
  }

  // ---- section rendering ---------------------------------------------

  function renderSections() {
    els.grid.innerHTML = "";
    state.sectionEls = [];
    state.sectionKeys = [];

    let displayNum = 0;
    state.sections.forEach((sec, idx) => {
      if (sec.visible === false) return; // archived — not rendered on display
      displayNum++;

      const wrap = document.createElement("div");
      wrap.className = "section";

      const h = document.createElement("h2");

      const addNear = document.createElement("button");
      addNear.type = "button";
      addNear.className = "section-add-near";
      addNear.textContent = "+";
      addNear.title = "옆에 새 섹션 추가";
      addNear.addEventListener("pointerdown", (e) => e.stopPropagation());
      addNear.addEventListener("click", (e) => {
        e.stopPropagation();
        addSectionNear(idx);
      });
      h.appendChild(addNear);

      const numSpan = document.createElement("span");
      numSpan.className = "num";
      numSpan.textContent = String(displayNum).padStart(2, "0");
      h.appendChild(numSpan);

      const titleSpan = document.createElement("span");
      titleSpan.className = "title-text";
      titleSpan.textContent = sec.title || "(제목 없음)";
      h.appendChild(titleSpan);

      const delSec = document.createElement("button");
      delSec.type = "button";
      delSec.className = "section-delete";
      delSec.textContent = "×";
      delSec.title = "아카이브로 숨김 (영구 삭제 아님)";
      delSec.addEventListener("pointerdown", (e) => e.stopPropagation());
      delSec.addEventListener("click", (e) => {
        e.stopPropagation();
        state.sections[idx].visible = false;
        saveOverlay();
        renderSections();
        showToast("아카이브로 이동");
      });
      h.appendChild(delSec);

      wrap.appendChild(h);

      attachEdit(titleSpan, (newText) => {
        state.sections[idx].title = newText || "(제목 없음)";
        // id stays — position preserved across renames
        saveOverlay();
        renderSections();
      });

      let ul = null;
      sec.blocks.forEach((b, bIdx) => {
        if (b.type === "bullet") {
          if (!ul) { ul = document.createElement("ul"); wrap.appendChild(ul); }
          const li = document.createElement("li");

          const txt = document.createElement("span");
          txt.className = "txt";
          txt.textContent = b.text;
          li.appendChild(txt);

          const delItem = document.createElement("button");
          delItem.type = "button";
          delItem.className = "item-delete";
          delItem.textContent = "×";
          delItem.title = "항목 삭제";
          delItem.addEventListener("pointerdown", (e) => e.stopPropagation());
          delItem.addEventListener("click", (e) => {
            e.stopPropagation();
            state.sections[idx].blocks.splice(bIdx, 1);
            saveOverlay();
            renderSections();
          });
          li.appendChild(delItem);

          attachEdit(txt, (newText) => {
            if (newText) state.sections[idx].blocks[bIdx].text = newText;
            else state.sections[idx].blocks.splice(bIdx, 1);
            saveOverlay();
            renderSections();
          });

          ul.appendChild(li);
        } else {
          ul = null;
          const p = document.createElement("p");
          p.textContent = b.text;
          attachEdit(p, (newText) => {
            if (newText) state.sections[idx].blocks[bIdx].text = newText;
            else state.sections[idx].blocks.splice(bIdx, 1);
            saveOverlay();
            renderSections();
          });
          wrap.appendChild(p);
        }
      });

      const addItemBtn = document.createElement("button");
      addItemBtn.type = "button";
      addItemBtn.className = "add-item";
      addItemBtn.textContent = "+ 항목";
      addItemBtn.addEventListener("pointerdown", (e) => e.stopPropagation());
      addItemBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        state.sections[idx].blocks.push({ type: "bullet", text: "새 항목" });
        saveOverlay();
        renderSections();
      });
      wrap.appendChild(addItemBtn);

      els.grid.appendChild(wrap);
      state.sectionEls.push(wrap);
      state.sectionKeys.push(sec.id);
      sec._el = wrap; // transient — for addSectionNear position lookup
      makeDraggable(wrap, sec.id);
    });

    layoutSections();
    updateArchiveBtn();
  }

  function addSectionNear(idx) {
    const W = window.innerWidth, H = window.innerHeight;
    const currentSec = state.sections[idx];
    const positions = loadPositions();
    let baseLeft = 100, baseTop = 100;
    if (positions[currentSec.id]) {
      baseLeft = positions[currentSec.id].lr * W;
      baseTop = positions[currentSec.id].tr * H;
    } else if (currentSec._el) {
      baseLeft = parseFloat(currentSec._el.style.left) || 0;
      baseTop = parseFloat(currentSec._el.style.top) || 0;
    }
    const newLeft = Math.max(0, Math.min(W - 200, baseLeft + 32));
    const newTop = Math.max(0, Math.min(H - 100, baseTop + 28));

    const newSec = {
      id: genNewId(),
      title: "새 섹션",
      visible: true,
      blocks: [{ type: "bullet", text: "새 항목" }],
    };
    state.sections.splice(idx + 1, 0, newSec);

    const all = loadPositions();
    all[newSec.id] = { lr: newLeft / W, tr: newTop / H };
    savePositions(all);

    saveOverlay();
    renderSections();
  }

  // ---- edit on double-click (custom modal — works in CEF where prompt is blocked) --

  // Manually detect double-click via click counting.
  // CEF/Wallpaper Engine doesn't reliably synthesize the native `dblclick`
  // event, but `click` works (× and + buttons prove this). So we count.
  const DBLCLICK_WINDOW_MS = 400;

  function attachEdit(el, onCommit) {
    let clickCount = 0;
    let resetTimer = null;

    el.addEventListener("click", (e) => {
      if (e.button !== undefined && e.button !== 0) return;
      clickCount++;
      if (clickCount >= 2) {
        e.preventDefault();
        e.stopPropagation();
        if (resetTimer) { clearTimeout(resetTimer); resetTimer = null; }
        clickCount = 0;
        showEditModal(el.textContent, onCommit);
        return;
      }
      if (resetTimer) clearTimeout(resetTimer);
      resetTimer = setTimeout(() => { clickCount = 0; resetTimer = null; }, DBLCLICK_WINDOW_MS);
    });

    // Native dblclick as a bonus path for environments that do fire it.
    el.addEventListener("dblclick", (e) => {
      e.preventDefault();
      e.stopPropagation();
      showEditModal(el.textContent, onCommit);
    });
  }

  let editModalEl = null;
  function ensureEditModal() {
    if (editModalEl) return editModalEl;
    const modal = document.createElement("div");
    modal.id = "edit-modal";
    modal.className = "modal hidden";
    modal.innerHTML =
      '<div class="modal-content">' +
        '<div class="modal-label">편집</div>' +
        '<input type="text" class="modal-input" autocomplete="off" spellcheck="false" />' +
        '<div class="modal-hint">Enter 확정 · Esc 취소 · 빈 칸으로 확정하면 삭제</div>' +
        '<div class="modal-actions">' +
          '<button type="button" class="modal-cancel">취소</button>' +
          '<button type="button" class="modal-confirm">확인</button>' +
        '</div>' +
      '</div>';
    document.body.appendChild(modal);
    editModalEl = modal;
    return modal;
  }

  let modalOpen = false;
  function showEditModal(currentText, onCommit) {
    if (modalOpen) return; // ignore duplicate triggers
    modalOpen = true;
    const modal = ensureEditModal();
    const input = modal.querySelector(".modal-input");
    const confirmBtn = modal.querySelector(".modal-confirm");
    const cancelBtn = modal.querySelector(".modal-cancel");

    input.value = currentText;
    modal.classList.remove("hidden");

    // Aggressive focus — give CEF time to make the input focus-able.
    const tryFocus = (attempt = 0) => {
      input.focus();
      try { input.select(); } catch {}
      if (document.activeElement !== input && attempt < 8) {
        setTimeout(() => tryFocus(attempt + 1), 30);
      }
    };
    requestAnimationFrame(() => tryFocus(0));

    let settled = false;
    const commit = () => {
      if (settled) return;
      settled = true;
      const value = input.value.replace(/\s+/g, " ").trim();
      cleanup();
      onCommit(value);
    };
    const cancel = () => {
      if (settled) return;
      settled = true;
      cleanup();
    };
    const onKey = (e) => {
      // stopPropagation so this never bubbles to global handlers
      e.stopPropagation();
      if (e.key === "Enter") { e.preventDefault(); commit(); }
      else if (e.key === "Escape") { e.preventDefault(); cancel(); }
    };
    const onBackdrop = (e) => {
      if (e.target === modal) cancel();
    };
    function cleanup() {
      modal.classList.add("hidden");
      confirmBtn.removeEventListener("click", commit);
      cancelBtn.removeEventListener("click", cancel);
      input.removeEventListener("keydown", onKey);
      modal.removeEventListener("mousedown", onBackdrop);
      input.value = "";
      modalOpen = false;
    }

    confirmBtn.addEventListener("click", commit);
    cancelBtn.addEventListener("click", cancel);
    input.addEventListener("keydown", onKey);
    modal.addEventListener("mousedown", onBackdrop);
  }

  // ---- archive (soft-delete) ------------------------------------------

  function ensureArchiveBtn() {
    let btn = document.getElementById("archive-btn");
    if (btn) return btn;
    btn = document.createElement("button");
    btn.id = "archive-btn";
    btn.type = "button";
    btn.title = "아카이브 (숨긴 섹션 복원/영구삭제)";
    btn.innerHTML = '<span class="archive-icon">📦</span><span class="archive-count">0</span>';
    btn.addEventListener("click", showArchiveModal);
    document.body.appendChild(btn);
    return btn;
  }

  function updateArchiveBtn() {
    const btn = ensureArchiveBtn();
    const count = state.sections.filter((s) => s.visible === false).length;
    btn.querySelector(".archive-count").textContent = count;
    btn.style.display = count > 0 ? "" : "none";
  }

  function ensureArchiveModal() {
    let modal = document.getElementById("archive-modal");
    if (modal) return modal;
    modal = document.createElement("div");
    modal.id = "archive-modal";
    modal.className = "modal hidden";
    modal.innerHTML =
      '<div class="modal-content modal-wide">' +
        '<div class="modal-label">아카이브</div>' +
        '<div class="modal-hint">숨긴 섹션을 복원하거나 영구 삭제합니다</div>' +
        '<div class="archive-list"></div>' +
        '<div class="modal-actions">' +
          '<button type="button" class="modal-cancel modal-close">닫기</button>' +
        '</div>' +
      '</div>';
    document.body.appendChild(modal);
    modal.addEventListener("mousedown", (e) => {
      if (e.target === modal) modal.classList.add("hidden");
    });
    modal.querySelector(".modal-close").addEventListener("click", () => {
      modal.classList.add("hidden");
    });
    return modal;
  }

  function showArchiveModal() {
    const modal = ensureArchiveModal();
    renderArchiveList();
    modal.classList.remove("hidden");
  }

  function renderArchiveList() {
    const modal = ensureArchiveModal();
    const list = modal.querySelector(".archive-list");
    list.innerHTML = "";

    const archived = [];
    state.sections.forEach((sec, idx) => {
      if (sec.visible === false) archived.push({ sec, idx });
    });

    if (archived.length === 0) {
      const empty = document.createElement("div");
      empty.className = "archive-empty";
      empty.textContent = "아카이브가 비어 있습니다";
      list.appendChild(empty);
      return;
    }

    archived.forEach(({ sec }) => {
      const item = document.createElement("div");
      item.className = "archive-item";

      const info = document.createElement("div");
      info.className = "archive-info";
      const title = document.createElement("div");
      title.className = "archive-title";
      title.textContent = sec.title || "(제목 없음)";
      const meta = document.createElement("div");
      meta.className = "archive-meta";
      const itemCount = (sec.blocks || []).length;
      meta.textContent = `${itemCount}개 항목`;
      info.appendChild(title);
      info.appendChild(meta);

      const actions = document.createElement("div");
      actions.className = "archive-actions";

      const restoreBtn = document.createElement("button");
      restoreBtn.type = "button";
      restoreBtn.className = "archive-restore";
      restoreBtn.textContent = "복원";
      restoreBtn.addEventListener("click", () => {
        const realIdx = state.sections.indexOf(sec);
        if (realIdx === -1) return;
        state.sections[realIdx].visible = true;
        saveOverlay();
        renderSections();
        renderArchiveList();
        showToast(`"${sec.title}" 복원됨`);
      });

      const deleteBtn = document.createElement("button");
      deleteBtn.type = "button";
      deleteBtn.className = "archive-delete";
      deleteBtn.textContent = "영구 삭제";
      let pendingDelete = false;
      let pendingTimer = null;
      deleteBtn.addEventListener("click", () => {
        if (!pendingDelete) {
          pendingDelete = true;
          deleteBtn.textContent = "확실? 다시 클릭";
          deleteBtn.classList.add("danger");
          pendingTimer = setTimeout(() => {
            pendingDelete = false;
            deleteBtn.textContent = "영구 삭제";
            deleteBtn.classList.remove("danger");
          }, 3000);
          return;
        }
        clearTimeout(pendingTimer);
        const realIdx = state.sections.indexOf(sec);
        if (realIdx === -1) return;
        // remove position storage too
        const all = loadPositions();
        if (all[sec.id]) {
          delete all[sec.id];
          savePositions(all);
        }
        state.sections.splice(realIdx, 1);
        saveOverlay();
        renderSections();
        renderArchiveList();
        showToast(`"${sec.title}" 영구 삭제됨`);
      });

      actions.appendChild(restoreBtn);
      actions.appendChild(deleteBtn);

      item.appendChild(info);
      item.appendChild(actions);
      list.appendChild(item);
    });
  }

  // ---- layout ----------------------------------------------------------

  function layoutSections() {
    const positions = loadPositions();
    const W = window.innerWidth, H = window.innerHeight;
    const padX = W * 0.04;
    const topY = H * 0.10;
    const gapX = 24, gapY = 16;
    const secW = state.sectionWidth;

    const usableW = W - padX * 2;
    const cols = Math.max(1, Math.floor((usableW + gapX) / (secW + gapX)));
    const totalColsW = cols * secW + (cols - 1) * gapX;
    const startX = (W - totalColsW) / 2;
    const colHeights = new Array(cols).fill(topY);

    state.sectionEls.forEach((el, i) => {
      const key = state.sectionKeys[i];
      const saved = positions[key];
      if (saved && typeof saved.lr === "number" && typeof saved.tr === "number") {
        el.style.left = Math.round(saved.lr * W) + "px";
        el.style.top = Math.round(saved.tr * H) + "px";
        return;
      }
      let shortest = 0;
      for (let c = 1; c < cols; c++) {
        if (colHeights[c] < colHeights[shortest]) shortest = c;
      }
      const x = startX + shortest * (secW + gapX);
      const y = colHeights[shortest];
      el.style.left = Math.round(x) + "px";
      el.style.top = Math.round(y) + "px";
      colHeights[shortest] = y + el.offsetHeight + gapY;
    });
  }

  // ---- drag ------------------------------------------------------------

  function makeDraggable(el, key) {
    const handle = el.querySelector("h2");
    if (!handle) return;
    handle.addEventListener("dragstart", (e) => e.preventDefault());

    handle.addEventListener("mousedown", (e) => {
      if (e.button !== 0) return;
      if (document.querySelector(".editing")) return;
      if (e.target.closest("button")) return;

      const startX = e.clientX, startY = e.clientY;
      const origLeft = parseFloat(el.style.left) || 0;
      const origTop = parseFloat(el.style.top) || 0;
      let dragging = false;

      function onMove(ev) {
        const dx = ev.clientX - startX;
        const dy = ev.clientY - startY;
        if (!dragging) {
          if (Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
          dragging = true;
          el.classList.add("dragging");
          document.body.classList.add("is-dragging");
        }
        ev.preventDefault();
        const W = window.innerWidth, H = window.innerHeight;
        let nx = origLeft + dx;
        let ny = origTop + dy;
        nx = Math.max(-el.offsetWidth + 80, Math.min(W - 80, nx));
        ny = Math.max(0, Math.min(H - 40, ny));
        el.style.left = nx + "px";
        el.style.top = ny + "px";
      }
      function onUp() {
        document.removeEventListener("mousemove", onMove);
        document.removeEventListener("mouseup", onUp);
        el.classList.remove("dragging");
        document.body.classList.remove("is-dragging");
        if (dragging) {
          const W = window.innerWidth, H = window.innerHeight;
          const left = parseFloat(el.style.left) || 0;
          const top = parseFloat(el.style.top) || 0;
          const all = loadPositions();
          all[key] = { lr: left / W, tr: top / H };
          savePositions(all);
        }
      }
      document.addEventListener("mousemove", onMove);
      document.addEventListener("mouseup", onUp);
    });
  }

  function resetPositions() {
    try { localStorage.removeItem(STORAGE_KEY); } catch {}
    // Also clear footer position (but keep hidden flag).
    const s = loadFooterState();
    delete s.lr; delete s.tr;
    saveFooterState(s);
    layoutSections();
    layoutFooter();
  }

  // ---- footer: layout, drag, hide/restore -----------------------------

  function layoutFooter() {
    const s = loadFooterState();
    if (typeof s.lr === "number" && typeof s.tr === "number") {
      const W = window.innerWidth, H = window.innerHeight;
      els.footerBox.classList.add("positioned");
      els.footerBox.style.left = Math.round(s.lr * W) + "px";
      els.footerBox.style.top = Math.round(s.tr * H) + "px";
    } else {
      els.footerBox.classList.remove("positioned");
      els.footerBox.style.left = "";
      els.footerBox.style.top = "";
    }
  }

  function applyFooterVisibility() {
    const we = state.showFooter !== false;
    const s = loadFooterState();
    const userHidden = !!s.hidden;
    els.footerBox.classList.toggle("hidden", !we);
    els.footerBox.classList.toggle("user-hidden", userHidden);
    const restoreBtn = ensureFooterRestoreBtn();
    restoreBtn.style.display = (we && userHidden) ? "" : "none";
  }

  function initFooterControls() {
    if (els.footerBox.querySelector(".footer-hide")) return;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "footer-hide";
    btn.textContent = "×";
    btn.title = "숨기기";
    btn.addEventListener("pointerdown", (e) => e.stopPropagation());
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const s = loadFooterState();
      s.hidden = true;
      saveFooterState(s);
      applyFooterVisibility();
    });
    els.footerBox.appendChild(btn);
  }

  function ensureFooterRestoreBtn() {
    let btn = document.getElementById("footer-restore");
    if (btn) return btn;
    btn = document.createElement("button");
    btn.id = "footer-restore";
    btn.type = "button";
    btn.textContent = "···";
    btn.title = "하단 문구 다시 표시";
    btn.addEventListener("click", () => {
      const s = loadFooterState();
      delete s.hidden;
      saveFooterState(s);
      applyFooterVisibility();
    });
    document.body.appendChild(btn);
    return btn;
  }

  function makeFooterDraggable() {
    const el = els.footerBox;
    el.addEventListener("dragstart", (e) => e.preventDefault());

    el.addEventListener("mousedown", (e) => {
      if (e.button !== 0) return;
      if (document.querySelector(".editing")) return;
      if (e.target.closest("button")) return;

      const startX = e.clientX, startY = e.clientY;
      const rect = el.getBoundingClientRect();
      const origLeft = rect.left;
      const origTop = rect.top;
      let dragging = false;

      function onMove(ev) {
        const dx = ev.clientX - startX;
        const dy = ev.clientY - startY;
        if (!dragging) {
          if (Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
          dragging = true;
          el.classList.add("dragging", "positioned");
          document.body.classList.add("is-dragging");
        }
        ev.preventDefault();
        const W = window.innerWidth, H = window.innerHeight;
        let nx = origLeft + dx;
        let ny = origTop + dy;
        nx = Math.max(0, Math.min(W - el.offsetWidth, nx));
        ny = Math.max(0, Math.min(H - el.offsetHeight, ny));
        el.style.left = nx + "px";
        el.style.top = ny + "px";
      }
      function onUp() {
        document.removeEventListener("mousemove", onMove);
        document.removeEventListener("mouseup", onUp);
        el.classList.remove("dragging");
        document.body.classList.remove("is-dragging");
        if (dragging) {
          const W = window.innerWidth, H = window.innerHeight;
          const left = parseFloat(el.style.left) || 0;
          const top = parseFloat(el.style.top) || 0;
          const s = loadFooterState();
          s.lr = left / W;
          s.tr = top / H;
          saveFooterState(s);
        }
      }
      document.addEventListener("mousemove", onMove);
      document.addEventListener("mouseup", onUp);
    });
  }

  // ---- footer rotation -------------------------------------------------

  function pickNextRotating() {
    if (!state.rotating.length) return "";
    if (state.rotating.length === 1) return state.rotating[0];
    let idx;
    do { idx = Math.floor(Math.random() * state.rotating.length); }
    while (idx === state.currentRotateIdx);
    state.currentRotateIdx = idx;
    return state.rotating[idx];
  }
  function showNextRotating(fade = true) {
    const next = pickNextRotating();
    if (!fade) { els.footerText.textContent = next; return; }
    els.footerText.classList.add("fade");
    setTimeout(() => {
      els.footerText.textContent = next;
      els.footerText.classList.remove("fade");
    }, 500);
  }
  function restartRotateTimer() {
    if (state.rotateTimer) clearInterval(state.rotateTimer);
    if (state.rotating.length <= 1) return;
    const ms = Math.max(1, state.rotateIntervalMin) * 60 * 1000;
    state.rotateTimer = setInterval(() => showNextRotating(true), ms);
  }

  // ---- helpers ---------------------------------------------------------

  function setCssVar(name, value) {
    document.documentElement.style.setProperty(name, value);
  }
  function weColorToCss(v) {
    if (typeof v !== "string") return null;
    const parts = v.split(" ").map(parseFloat);
    if (parts.length !== 3 || parts.some(Number.isNaN)) return null;
    const [r, g, b] = parts.map((c) => Math.round(c * 255));
    return `rgb(${r}, ${g}, ${b})`;
  }
  function applyBackgroundImage(filePath) {
    if (!filePath) { els.bgImage.style.backgroundImage = ""; return; }
    const url = `file:///${filePath}`.replace(/\\/g, "/");
    els.bgImage.style.backgroundImage = `url("${url}")`;
  }
  function updateEmptyState() {
    const isEmpty =
      state.everLoaded &&
      !state.headerTitle &&
      state.sections.length === 0 &&
      state.rotating.length === 0;
    els.root.classList.toggle("is-empty", isEmpty);
  }

  function showToast(msg) {
    const t = document.createElement("div");
    t.className = "toast";
    t.textContent = msg;
    document.body.appendChild(t);
    setTimeout(() => t.remove(), 2400);
  }

  // ---- date ------------------------------------------------------------

  const DAY_KR = ["일요일","월요일","화요일","수요일","목요일","금요일","토요일"];
  const pad = (n) => (n < 10 ? "0" + n : "" + n);
  function updateDate() {
    const now = new Date();
    els.dateLine.textContent = `${now.getFullYear()}. ${pad(now.getMonth() + 1)}. ${pad(now.getDate())}`;
    els.dayLine.textContent = DAY_KR[now.getDay()];
  }

  // ---- Wallpaper Engine bridge ----------------------------------------

  window.wallpaperPropertyListener = {
    applyUserProperties(properties) {
      if (properties.content_file) {
        const v = (properties.content_file.value || "").trim();
        const next = v || DEFAULT_FILE;
        if (next !== state.contentFile) {
          state.contentFile = next;
          state.lastContentText = null;
          loadContent();
        }
      }

      if (properties.section_width) {
        state.sectionWidth = Number(properties.section_width.value) || 320;
        setCssVar("--section-width", state.sectionWidth + "px");
        layoutSections();
      }

      if (properties.footer_label) {
        els.footerLabel.textContent = (properties.footer_label.value || "").trim();
      }
      if (properties.rotate_interval) {
        state.rotateIntervalMin = Number(properties.rotate_interval.value) || 10;
        restartRotateTimer();
      }

      if (properties.show_date) {
        els.dateBox.classList.toggle("hidden", !properties.show_date.value);
      }
      if (properties.show_footer) {
        state.showFooter = !!properties.show_footer.value;
        // Toggling the WE master switch ON also clears the local hide flag,
        // which doubles as a restore path if the in-wallpaper × is unreachable.
        if (state.showFooter) {
          const s = loadFooterState();
          if (s.hidden) { delete s.hidden; saveFooterState(s); }
        }
        applyFooterVisibility();
      }

      if (properties.text_size) {
        const v = Number(properties.text_size.value) || 16;
        setCssVar("--text-size", v + "px");
        setCssVar("--title-size", Math.round(v * 1.18) + "px");
        setCssVar("--header-size", Math.round(v * 1.6) + "px");
        setCssVar("--date-size", Math.round(v * 0.95) + "px");
        layoutSections();
      }
      if (properties.footer_size) {
        setCssVar("--footer-size", (Number(properties.footer_size.value) || 18) + "px");
      }
      if (properties.line_height) {
        setCssVar("--line-height", String(Number(properties.line_height.value) || 1.55));
        layoutSections();
      }

      if (properties.text_color) {
        const c = weColorToCss(properties.text_color.value); if (c) setCssVar("--text-color", c);
      }
      if (properties.accent_color) {
        const c = weColorToCss(properties.accent_color.value); if (c) setCssVar("--accent-color", c);
      }

      if (properties.bg_dim) {
        const v = Number(properties.bg_dim.value);
        if (!Number.isNaN(v)) setCssVar("--bg-dim", String(v));
      }
      if (properties.bg_image) {
        applyBackgroundImage(properties.bg_image.value);
      }

      if (properties.reset_layout) {
        const cur = !!properties.reset_layout.value;
        if (cur && state.lastResetFlag === false) resetPositions();
        state.lastResetFlag = cur;
      }
      if (properties.revert_content) {
        const cur = !!properties.revert_content.value;
        if (cur && state.lastRevertFlag === false) {
          clearOverlay();
          state.lastContentText = null;
          loadContent();
          showToast("내용을 data.md 로 복원");
        }
        state.lastRevertFlag = cur;
      }

      updateEmptyState();
    },
  };

  // ---- resize handling -------------------------------------------------

  let resizeTimer = null;
  window.addEventListener("resize", () => {
    if (resizeTimer) clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      layoutSections();
      layoutFooter();
    }, 100);
  });

  // ---- init ------------------------------------------------------------

  function init() {
    updateDate();
    setInterval(updateDate, 60 * 1000);
    initFooterControls();
    makeFooterDraggable();
    layoutFooter();
    applyFooterVisibility();
    ensureArchiveBtn();
    updateArchiveBtn();
    loadContent();
    setInterval(loadContent, POLL_INTERVAL_MS);
  }
  init();
})();
