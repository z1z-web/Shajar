const STORAGE_KEY = "sajarah_v4_state";
const BYOK_KEY = "sajarah_byok_gemini";

const DEFAULT_STATE = {
  title: "شجرتي",
  subtitle: "سجل العائلة التفاعلي",
  description: "سجل عائلي مفتوح يسهّل استعراض الفروع وكشف القرابة وإضافة الذرية بكتابة مباشرة.",
  owner: {
    name: "منشئ السجل",
    role: "المشرف على السجل",
    whatsapp: ""
  },
  mode: "admin", // admin | reader
  settings: {
    showWomen: true,
    showSpouses: true,
    motionEnabled: true,
    dir: "down"
  },
  people: [
    { id: "p1", name: "الجد الأكبر", gender: "M", fatherId: "", motherId: "", spouseId: "p2", photo: "", bio: "جذر السجل العائلي." },
    { id: "p2", name: "الجدة الكبرى", gender: "F", fatherId: "", motherId: "", spouseId: "p1", photo: "", bio: "" },
    { id: "p3", name: "أحمد بن الجد الأكبر", gender: "M", fatherId: "p1", motherId: "p2", spouseId: "p4", photo: "", bio: "" },
    { id: "p4", name: "فاطمة", gender: "F", fatherId: "", motherId: "", spouseId: "p3", photo: "", bio: "" },
    { id: "p5", name: "خالد بن أحمد", gender: "M", fatherId: "p3", motherId: "p4", spouseId: "", photo: "", bio: "" },
    { id: "p6", name: "سارة بنت أحمد", gender: "F", fatherId: "p3", motherId: "p4", spouseId: "", photo: "", bio: "" }
  ],
  collapsed: [],
  selectedId: "p1",
  highlightIds: [],
  history: []
};

let state = loadState();
let undoStack = [];
let redoStack = [];
let zoom = 1;
let pan = { x: 0, y: 0 };
let dragging = false;
let dragStart = { x: 0, y: 0 };
let pendingDraft = [];

function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return structuredClone(DEFAULT_STATE);
    const parsed = JSON.parse(raw);
    return {
      ...structuredClone(DEFAULT_STATE),
      ...parsed,
      owner: { ...DEFAULT_STATE.owner, ...(parsed.owner || {}) },
      settings: { ...DEFAULT_STATE.settings, ...(parsed.settings || {}) }
    };
  } catch {
    return structuredClone(DEFAULT_STATE);
  }
}

function saveState(label = "تحديث", recordUndo = true) {
  if (recordUndo) {
    undoStack.push(JSON.stringify(state));
    if (undoStack.length > 30) undoStack.shift();
    redoStack = [];
    state.history = [{ at: new Date().toLocaleTimeString("ar-SA"), label }, ...(state.history || [])].slice(0, 20);
  }
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  renderAll();
  if (recordUndo) showToast(`تم: ${label}`);
}

function undo() {
  if (!undoStack.length) return;
  redoStack.push(JSON.stringify(state));
  state = JSON.parse(undoStack.pop());
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  renderAll();
  showToast("تم التراجع", false);
}

function redo() {
  if (!redoStack.length) return;
  undoStack.push(JSON.stringify(state));
  state = JSON.parse(redoStack.pop());
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  renderAll();
  showToast("تمت الإعادة", false);
}

let toastTimer = null;
function showToast(msg, canUndo = true) {
  const el = document.getElementById("toast");
  document.getElementById("toastText").textContent = msg;
  document.getElementById("toastUndo").classList.toggle("hidden", !canUndo || !undoStack.length);
  el.classList.remove("hidden");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add("hidden"), 4500);
}

const byId = id => state.people.find(p => p.id === id) || null;
const norm = s => (s || "").replace(/\s+/g, " ").trim();

function findOrCreatePersonByName(name, gender = "M") {
  const clean = norm(name);
  if (!clean || /(?:أبناؤه|ابناؤه|بناته|بناتها|زوجته|زوجها)[:：]/i.test(clean)) return "";
  const existing = state.people.find(p => norm(p.name) === clean);
  if (existing) return existing.id;
  const id = "p_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 6);
  state.people.push({ id, name: clean, gender, fatherId: "", motherId: "", spouseId: "", photo: "", bio: "" });
  return id;
}

function parentsOf(p) {
  return [byId(p.fatherId), byId(p.motherId)].filter(Boolean);
}

function childrenOf(id) {
  return state.people.filter(p => p.fatherId === id || p.motherId === id);
}

function lineageChain(id) {
  const chain = [];
  const seen = new Set();
  let cur = byId(id);
  while (cur && !seen.has(cur.id)) {
    seen.add(cur.id);
    chain.push(cur);
    cur = byId(cur.fatherId) || byId(cur.motherId);
  }
  return chain;
}

function ancestorsMap(id) {
  const map = new Map(); // id -> dist
  const q = [{ id, d: 0 }];
  while (q.length) {
    const { id: curId, d } = q.shift();
    if (map.has(curId)) continue;
    map.set(curId, d);
    const p = byId(curId);
    if (!p) continue;
    if (p.fatherId) q.push({ id: p.fatherId, d: d + 1 });
    if (p.motherId) q.push({ id: p.motherId, d: d + 1 });
  }
  return map;
}

function describeRelationship(idA, idB) {
  const a = byId(idA), b = byId(idB);
  if (!a || !b) return "اختر شخصين.";
  if (a.id === b.id) {
    state.highlightIds = [a.id];
    return `الشخص نفسه: ${a.name}`;
  }
  if (a.spouseId === b.id || b.spouseId === a.id) {
    state.highlightIds = [a.id, b.id];
    return `${a.name} زوج/زوجة ${b.name}`;
  }
  if (b.fatherId === a.id) {
    state.highlightIds = [a.id, b.id];
    return `${a.name} هو الأب المباشر لـ ${b.name}`;
  }
  if (b.motherId === a.id) {
    state.highlightIds = [a.id, b.id];
    return `${a.name} هي الأم المباشرة لـ ${b.name}`;
  }
  if (a.fatherId === b.id) {
    state.highlightIds = [a.id, b.id];
    return `${a.name} هو الابن المباشر لـ ${b.name}`;
  }
  if (a.motherId === b.id) {
    state.highlightIds = [a.id, b.id];
    return `${a.name} هي الابنة المباشرة لـ ${b.name}`;
  }

  const ancA = ancestorsMap(a.id);
  const ancB = ancestorsMap(b.id);
  let best = null;
  for (const [id, dA] of ancA.entries()) {
    if (ancB.has(id)) {
      const dB = ancB.get(id);
      const score = dA + dB;
      if (!best || score < best.score) best = { id, dA, dB, score };
    }
  }
  if (!best) {
    state.highlightIds = [a.id, b.id];
    return "لا يوجد نسب مشترك مسجل بينهما.";
  }

  const common = byId(best.id);
  const pathA = [...ancA.keys()].slice(0, best.dA + 1);
  const pathB = [...ancB.keys()].slice(0, best.dB + 1);
  state.highlightIds = [...new Set([...pathA, ...pathB])];

  if (best.dA === 0) return `${a.name} هو ${best.dB === 2 ? "الجد" : "جد أعلى"} لـ ${b.name} (عبر ${common.name})`;
  if (best.dB === 0) return `${a.name} هو ${best.dA === 2 ? "الحفيد" : "من الذرية"} لـ ${b.name} (عبر ${common.name})`;
  if (best.dA === 1 && best.dB === 1) return `${a.name} و ${b.name} أخوان/أشقاء (الوالد المشترك: ${common.name})`;
  if (best.dA === 2 && best.dB === 2) return `${a.name} و ${b.name} أبناء عمومة/خؤولة (الجد المشترك: ${common.name})`;
  return `يشتركان في ${common.name} (بُعد ${a.name}: ${best.dA}، بُعد ${b.name}: ${best.dB})`;
}

function parseLineageSmart(text) {
  const draft = [];
  const raw = norm(text);
  if (!raw) return draft;

  // Split children clause if present
  let mainPart = raw;
  let kidsPart = "";
  const kidsMatch = raw.match(/(?:،|,|;|\.)?\s*(?:أبناؤه|ابناؤه|أولاده|ذريته|بناته)\s*[:：]\s*(.+)$/i);
  if (kidsMatch) {
    kidsPart = kidsMatch[1];
    mainPart = raw.slice(0, kidsMatch.index);
  }

  let spouseName = "";
  const spouseMatch = mainPart.match(/(?:،|,)?\s*(?:زوجته|زوجها|قرينه|قرينتها)\s*[:：]?\s*([^،,]+)$/i);
  if (spouseMatch) {
    spouseName = norm(spouseMatch[1]);
    mainPart = mainPart.slice(0, spouseMatch.index);
  }

  const tokens = mainPart.split(/\s+(?:بن|بنت|ابن|ابنة)\s+/i).map(norm).filter(Boolean);
  for (let i = 0; i < tokens.length; i++) {
    const isFemale = i === 0 && /^(?:بنت|ابنة)/i.test(mainPart);
    draft.push({ name: tokens[i], gender: isFemale ? "F" : "M", role: i === 0 ? "primary" : "ancestor" });
  }

  if (spouseName) {
    draft.push({ name: spouseName, gender: tokens.length && draft[0]?.gender === "F" ? "M" : "F", role: "spouse" });
  }

  if (kidsPart) {
    kidsPart.split(/[،,، و]+/).map(norm).filter(Boolean).forEach(k => {
      const isF = /^(?:بنت|ابنة|أم|فاطمة|سارة|نورة|مريم|عائشة|زينب|هدى|ريم)/.test(k);
      draft.push({ name: k, gender: isF ? "F" : "M", role: "child" });
    });
  }
  return draft;
}

async function parseWithAI(text) {
  const key = (document.getElementById("byokKey").value || localStorage.getItem(BYOK_KEY) || "").trim();
  if (!key) throw new Error("أدخل مفتاح Gemini API في إدارة السجل أولاً.");
  const prompt = `حلل النص التالي وأعد JSON فقط كمصفوفة [{"name":"","gender":"M|F","role":"primary|ancestor|spouse|child"}]: ${text}`;
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(key)}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] })
  });
  if (!res.ok) throw new Error("تعذر الاتصال بواجهة Gemini.");
  const data = await res.json();
  const txt = data?.candidates?.[0]?.content?.parts?.[0]?.text || "[]";
  const m = txt.match(/\[[\s\S]*\]/);
  const arr = JSON.parse(m ? m[0] : "[]");
  return arr.map(x => ({
    name: norm(x.name),
    gender: x.gender === "F" ? "F" : "M",
    role: ["primary", "ancestor", "spouse", "child"].includes(x.role) ? x.role : "child"
  })).filter(x => x.name);
}

function visiblePeople() {
  return state.people.filter(p => {
    if (!state.settings.showWomen && p.gender === "F") return false;
    if (!state.settings.showSpouses && p.spouseId && !p.fatherId && !p.motherId && childrenOf(p.id).length === 0) return false;
    return true;
  });
}

function wrapLines(text, maxChars = 22) {
  const words = text.split(/\s+/);
  const lines = [];
  let line = "";
  for (const w of words) {
    if ((line + " " + w).trim().length <= maxChars) line = (line + " " + w).trim();
    else { if (line) lines.push(line); line = w; }
  }
  if (line) lines.push(line);
  return lines.slice(0, 2);
}

function measureNodeBox(p) {
  const clean = norm(p.name);
  const hasPhoto = Boolean(p.photo);
  const w = Math.max(180, Math.min(340, clean.length * 7.8 + (hasPhoto ? 86 : 48)));
  const h = clean.length > 34 ? 76 : 64;
  return { w, h };
}

function renderTree() {
  const people = visiblePeople();
  const linksLayer = document.getElementById("linksLayer");
  const spousesLayer = document.getElementById("spousesLayer");
  const nodesLayer = document.getElementById("nodesLayer");
  linksLayer.innerHTML = "";
  spousesLayer.innerHTML = "";
  nodesLayer.innerHTML = "";

  const roots = people.filter(p => !byId(p.fatherId) && !byId(p.motherId));
  const levels = new Map();
  const queue = roots.map(r => ({ id: r.id, depth: 0 }));
  const visited = new Set();

  while (queue.length) {
    const { id, depth } = queue.shift();
    if (visited.has(id)) continue;
    visited.add(id);
    if (!levels.has(depth)) levels.set(depth, []);
    levels.get(depth).push(id);
    if (!state.collapsed.includes(id)) {
      childrenOf(id).forEach(c => {
        if (people.some(x => x.id === c.id)) queue.push({ id: c.id, depth: depth + 1 });
      });
    }
  }
  people.forEach(p => {
    if (!visited.has(p.id)) {
      if (!levels.has(0)) levels.set(0, []);
      levels.get(0).push(p.id);
    }
  });

  const boxes = new Map();
  const maxDepth = Math.max(0, ...levels.keys());
  const gapX = 36;
  const gapY = 165;

  const rawRows = [];
  levels.forEach((ids, depth) => {
    const ordered = [];
    const used = new Set();
    ids.forEach(id => {
      if (used.has(id)) return;
      used.add(id);
      ordered.push(id);
      const p = byId(id);
      if (state.settings.showSpouses && p && p.spouseId && ids.includes(p.spouseId) && !used.has(p.spouseId)) {
        used.add(p.spouseId);
        ordered.push(p.spouseId);
      }
    });
    const yDepth = state.settings.dir === "up" ? (maxDepth - depth) : depth;
    const y = 90 + yDepth * gapY;
    const items = ordered.map(id => {
      const p = byId(id);
      return p ? { id, box: measureNodeBox(p) } : null;
    }).filter(Boolean);
    const totalW = items.reduce((acc, it, idx) => acc + it.box.w + (idx ? gapX : 0), 0);
    rawRows.push({ y, items, totalW });
  });

  const canvasCenter = 800;
  rawRows.forEach(row => {
    let cursorX = Math.max(48, canvasCenter - row.totalW / 2);
    row.items.forEach(it => {
      boxes.set(it.id, {
        x: cursorX,
        y: row.y,
        w: it.box.w,
        h: it.box.h,
        cx: cursorX + it.box.w / 2,
        cy: row.y + it.box.h / 2
      });
      cursorX += it.box.w + gapX;
    });
  });

  boxes.forEach((box, id) => {
    const p = byId(id);
    if (!p) return;
    const g = document.createElementNS("http://www.w3.org/2000/svg", "g");
    g.setAttribute("transform", `translate(${box.x}, ${box.y})`);
    g.setAttribute("class", `node-card ${p.gender === "F" ? "female" : ""} ${hi.has(p.id) || state.selectedId === p.id ? "highlight" : ""}`);

    const rect = document.createElementNS("http://www.w3.org/2000/svg", "rect");
    rect.setAttribute("width", String(box.w));
    rect.setAttribute("height", String(box.h));
    rect.setAttribute("class", "node-rect");

    const fo = document.createElementNS("http://www.w3.org/2000/svg", "foreignObject");
    fo.setAttribute("width", String(box.w));
    fo.setAttribute("height", String(box.h));

    const div = document.createElement("div");
    div.setAttribute("xmlns", "http://www.w3.org/1999/xhtml");
    div.className = "node-label";
    if (p.photo) {
      const img = document.createElement("img");
      img.src = p.photo;
      img.alt = p.name;
      img.className = "node-avatar";
      div.appendChild(img);
    }
    const span = document.createElement("span");
    span.textContent = p.name;
    div.appendChild(span);
    fo.appendChild(div);

    g.append(rect, fo);
    g.addEventListener("click", () => {
      state.selectedId = p.id;
      state.highlightIds = lineageChain(p.id).map(x => x.id);
      renderLineageBar();
      renderTree();
      openPersonModal(p.id);
    });
    nodesLayer.appendChild(g);
  });

  document.getElementById("viewport").setAttribute("transform", `translate(${pan.x},${pan.y}) scale(${zoom})`);
}

function renderLineageBar() {
  const bar = document.getElementById("lineageBar");
  const chain = lineageChain(state.selectedId);
  if (!chain.length) {
    bar.innerHTML = '<span class="muted">اختر فرداً لعرض سلسلة نسبه.</span>';
    return;
  }
  bar.innerHTML = '<strong>سلسلة النسب:</strong> ' + chain.map((p, i) =>
    `<button class="chip" data-jump="${p.id}">${p.name}</button>${i < chain.length - 1 ? " ← " : ""}`
  ).join("");
  bar.querySelectorAll("[data-jump]").forEach(btn => {
    btn.addEventListener("click", () => {
      state.selectedId = btn.dataset.jump;
      state.highlightIds = lineageChain(btn.dataset.jump).map(x => x.id);
      renderLineageBar();
      renderTree();
    });
  });
}

function renderPeople() {
  const q = (document.getElementById("searchInput").value || "").trim().toLowerCase();
  const grid = document.getElementById("peopleGrid");
  const list = visiblePeople().filter(p => !q || p.name.toLowerCase().includes(q) || (p.bio || "").toLowerCase().includes(q));
  grid.innerHTML = list.map(p => `
    <div class="person-card" data-open="${p.id}">
      ${p.photo ? `<img class="avatar-sm" src="${p.photo}" alt="${p.name}" />` : `<div class="avatar-sm">${p.gender === "F" ? "♀" : "♂"}</div>`}
      <div>
        <strong>${p.name}</strong>
        <div class="muted">${p.gender === "F" ? "أنثى" : "ذكر"} · الأبناء: ${childrenOf(p.id).length}</div>
        <p class="muted">${p.bio || "لا توجد سيرة مسجلة."}</p>
      </div>
    </div>
  `).join("");
  grid.querySelectorAll("[data-open]").forEach(card => card.addEventListener("click", () => openPersonModal(card.dataset.open)));
}

function renderDatalistsAndSelects() {
  document.getElementById("maleList").innerHTML = state.people.filter(p => p.gender === "M").map(p => `<option value="${p.name}">`).join("");
  document.getElementById("femaleList").innerHTML = state.people.filter(p => p.gender === "F").map(p => `<option value="${p.name}">`).join("");
  document.getElementById("peopleList").innerHTML = state.people.map(p => `<option value="${p.name}">`).join("");

  const relOpts = state.people.map(p => `<option value="${p.id}">${p.name}</option>`).join("");
  const relA = document.getElementById("relA");
  const relB = document.getElementById("relB");
  const prevA = relA.value, prevB = relB.value;
  relA.innerHTML = relOpts;
  relB.innerHTML = relOpts;
  if (prevA && byId(prevA)) relA.value = prevA;
  if (prevB && byId(prevB)) relB.value = prevB;
}

function renderModeAndOwner() {
  const isReader = state.mode === "reader";
  document.body.classList.toggle("reader-mode", isReader);
  document.body.classList.toggle("no-motion", !state.settings.motionEnabled);
  document.getElementById("btnMode").textContent = isReader ? "تفعيل وضع الإدارة" : "عرض العائلة (قراءة)";
  const banner = document.getElementById("modeBanner");
  banner.classList.toggle("reader", isReader);
  banner.textContent = isReader
    ? "أنت الآن في عرض العائلة (للقراءة وكشف القرابة واقتراح التعديل عبر واتساب فقط)."
    : "أنت الآن في وضع الإدارة: يمكنك إضافة الأبناء والبنات بالأسماء، وربط الأقارب مباشرة، والتراجع.";

  document.getElementById("appTitle").textContent = state.title;
  document.getElementById("appSubtitle").textContent = state.subtitle;
  document.getElementById("aboutTitle").textContent = state.title;
  document.getElementById("aboutDesc").textContent = state.description;
  document.getElementById("aboutOwner").textContent = `المنشئ: ${state.owner.name} (${state.owner.role})`;

  document.getElementById("ownerName").value = state.owner.name;
  document.getElementById("ownerRole").value = state.owner.role;
  document.getElementById("ownerWhatsapp").value = state.owner.whatsapp;
  document.getElementById("treeTitleInput").value = state.title;
  document.getElementById("treeDescInput").value = state.description;

  document.getElementById("showWomen").checked = state.settings.showWomen;
  document.getElementById("showSpouses").checked = state.settings.showSpouses;
  document.getElementById("motionEnabled").checked = state.settings.motionEnabled;
  document.getElementById("byokKey").value = localStorage.getItem(BYOK_KEY) || "";
  document.getElementById("btnDir").textContent = "الاتجاه: " + (state.settings.dir === "up" ? "للأعلى" : "للأسفل");
  document.getElementById("btnUndo").disabled = !undoStack.length;
  document.getElementById("btnRedo").disabled = !redoStack.length;
  document.getElementById("historyLog").innerHTML = (state.history || []).map(h => `<div>• ${h.at} — ${h.label}</div>`).join("");
}

function renderAll() {
  renderDatalistsAndSelects();
  renderModeAndOwner();
  renderTree();
  renderLineageBar();
  renderPeople();
}

function openPersonModal(id = "") {
  const modal = document.getElementById("personModal");
  const p = byId(id);
  document.getElementById("modalTitle").textContent = p ? "بيانات الفرد" : "إضافة فرد جديد";
  document.getElementById("pId").value = p ? p.id : "";
  document.getElementById("pName").value = p ? p.name : "";
  document.getElementById("pGender").value = p ? p.gender : "M";
  document.getElementById("pFatherName").value = p && byId(p.fatherId) ? byId(p.fatherId).name : "";
  document.getElementById("pMotherName").value = p && byId(p.motherId) ? byId(p.motherId).name : "";
  document.getElementById("pSpouseName").value = p && byId(p.spouseId) ? byId(p.spouseId).name : "";
  document.getElementById("pSonsInput").value = "";
  document.getElementById("pDaughtersInput").value = "";
  document.getElementById("pBio").value = p ? p.bio || "" : "";
  document.getElementById("pPhotoUrl").value = p ? p.photo || "" : "";
  document.getElementById("pPhotoPreview").src = (p && p.photo) || "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='76' height='76'%3E%3Crect width='76' height='76' rx='16' fill='%23e6eee9'/%3E%3Ctext x='38' y='45' font-size='24' text-anchor='middle' fill='%23102a21'%3E%F0%9F%8C%B3%3C/text%3E%3C/svg%3E";
  document.getElementById("btnDeletePerson").classList.toggle("hidden", !p);

  const chain = p ? lineageChain(p.id).map(x => x.name).join(" ← ") : "";
  document.getElementById("modalLineage").textContent = chain ? `النسب: ${chain}` : "فرد جديد";
  const kids = p ? childrenOf(p.id).map(x => x.name).join("، ") : "";
  document.getElementById("modalChildren").textContent = kids ? `الأبناء والبنات: ${kids}` : "لا يوجد أبناء مسجلون بعد.";
  modal.showModal();
}

function renderDraftPreview() {
  const box = document.getElementById("previewBox");
  if (!pendingDraft.length) { box.classList.add("hidden"); return; }
  box.classList.remove("hidden");
  box.innerHTML = `
    <strong>معاينة قبل الاعتماد:</strong>
    ${pendingDraft.map((d, i) => `
      <div class="draft-row">
        <input class="input" value="${d.name}" data-dname="${i}" />
        <select class="select full" data-dgender="${i}">
          <option value="M" ${d.gender === "M" ? "selected" : ""}>ذكر</option>
          <option value="F" ${d.gender === "F" ? "selected" : ""}>أنثى</option>
        </select>
        <select class="select full" data-drole="${i}">
          <option value="primary" ${d.role === "primary" ? "selected" : ""}>الشخص الأساسي</option>
          <option value="ancestor" ${d.role === "ancestor" ? "selected" : ""}>أب / جد</option>
          <option value="spouse" ${d.role === "spouse" ? "selected" : ""}>زوج / زوجة</option>
          <option value="child" ${d.role === "child" ? "selected" : ""}>ابن / ابنة</option>
        </select>
      </div>
    `).join("")}
    <button id="btnCommitDraft" class="btn primary">اعتماد وبناء الروابط</button>
  `;
  box.querySelectorAll("[data-dname]").forEach(el => el.addEventListener("input", e => pendingDraft[e.target.dataset.dname].name = e.target.value));
  box.querySelectorAll("[data-dgender]").forEach(el => el.addEventListener("change", e => pendingDraft[e.target.dataset.dgender].gender = e.target.value));
  box.querySelectorAll("[data-drole]").forEach(el => el.addEventListener("change", e => pendingDraft[e.target.dataset.drole].role = e.target.value));
  document.getElementById("btnCommitDraft").addEventListener("click", () => {
    const primary = pendingDraft.find(d => d.role === "primary") || pendingDraft[0];
    if (!primary) return;
    const primaryId = findOrCreatePersonByName(primary.name, primary.gender);
    const ancestors = pendingDraft.filter(d => d.role === "ancestor");
    let childRef = primaryId;
    for (const anc of ancestors) {
      const ancId = findOrCreatePersonByName(anc.name, anc.gender);
      const childObj = byId(childRef);
      if (childObj && !childObj.fatherId) childObj.fatherId = ancId;
      childRef = ancId;
    }
    const spouse = pendingDraft.find(d => d.role === "spouse");
    if (spouse) {
      const spId = findOrCreatePersonByName(spouse.name, spouse.gender);
      byId(primaryId).spouseId = spId;
      byId(spId).spouseId = primaryId;
    }
    pendingDraft.filter(d => d.role === "child").forEach(k => {
      const kId = findOrCreatePersonByName(k.name, k.gender);
      const kObj = byId(kId);
      if (byId(primaryId).gender === "F") kObj.motherId = primaryId;
      else kObj.fatherId = primaryId;
    });
    pendingDraft = [];
    box.classList.add("hidden");
    saveState("استيراد أنساب وذرية");
  });
}

// Events
document.querySelectorAll(".tab").forEach(tab => {
  tab.addEventListener("click", () => {
    document.querySelectorAll(".tab").forEach(t => t.classList.remove("active"));
    document.querySelectorAll(".panel").forEach(p => p.classList.remove("active"));
    tab.classList.add("active");
    document.getElementById("tab-" + tab.dataset.tab).classList.add("active");
  });
});

document.getElementById("btnMode").addEventListener("click", () => {
  state.mode = state.mode === "admin" ? "reader" : "admin";
  saveState(state.mode === "reader" ? "التبديل لعرض العائلة" : "التبديل لوضع الإدارة", false);
});
document.getElementById("btnUndo").addEventListener("click", undo);
document.getElementById("btnRedo").addEventListener("click", redo);
document.getElementById("toastUndo").addEventListener("click", undo);
document.getElementById("btnPresentation").addEventListener("click", () => document.body.classList.toggle("presentation"));

document.getElementById("btnDir").addEventListener("click", () => { state.settings.dir = state.settings.dir === "down" ? "up" : "down"; saveState("تغيير اتجاه الشجرة"); });
document.getElementById("btnExpandAll").addEventListener("click", () => { state.collapsed = []; saveState("فتح الفروع"); });
document.getElementById("btnCollapseAll").addEventListener("click", () => { state.collapsed = state.people.map(p => p.id); saveState("طي الفروع"); });
document.getElementById("btnRoot").addEventListener("click", () => {
  const chain = lineageChain(state.selectedId);
  const root = chain[chain.length - 1] || state.people[0];
  if (root) { state.selectedId = root.id; state.highlightIds = lineageChain(root.id).map(x => x.id); renderLineageBar(); renderTree(); }
});

document.getElementById("btnRel").addEventListener("click", () => {
  const relObj = findRelation(state.people, document.getElementById("relA").value, document.getElementById("relB").value); state.highlightIds = relObj.ids; const txt = relObj.text;
  const banner = document.getElementById("relBanner");
  banner.textContent = txt;
  banner.classList.remove("hidden");
  renderTree();
});

document.getElementById("btnZoomIn").addEventListener("click", () => { zoom = Math.min(2.2, zoom + 0.15); renderTree(); });
document.getElementById("btnZoomOut").addEventListener("click", () => { zoom = Math.max(0.45, zoom - 0.15); renderTree(); });
document.getElementById("btnZoomReset").addEventListener("click", () => { zoom = 1; pan = { x: 0, y: 0 }; renderTree(); });

const svg = document.getElementById("treeSvg");
svg.addEventListener("pointerdown", e => { if (e.target === svg) { dragging = true; document.body.classList.add("dragging"); dragStart = { x: e.clientX - pan.x, y: e.clientY - pan.y }; } });
window.addEventListener("pointermove", e => { if (!dragging) return; pan = { x: e.clientX - dragStart.x, y: e.clientY - dragStart.y }; renderTree(); });
window.addEventListener("pointerup", () => { dragging = false; document.body.classList.remove("dragging"); });

document.getElementById("searchInput").addEventListener("input", renderPeople);
document.getElementById("btnAddPerson").addEventListener("click", () => openPersonModal(""));
document.getElementById("closeModal").addEventListener("click", () => document.getElementById("personModal").close());

document.getElementById("pPhotoFile").addEventListener("change", e => {
  const file = e.target.files?.[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    document.getElementById("pPhotoUrl").value = reader.result;
    document.getElementById("pPhotoPreview").src = reader.result;
  };
  reader.readAsDataURL(file);
});
document.getElementById("btnClearPhoto").addEventListener("click", () => {
  document.getElementById("pPhotoUrl").value = "";
  document.getElementById("pPhotoPreview").src = "";
});

document.getElementById("personForm").addEventListener("submit", e => {
  e.preventDefault();
  if (state.mode !== "admin") return;
  const existingId = document.getElementById("pId").value;
  const name = norm(document.getElementById("pName").value);
  const gender = document.getElementById("pGender").value;
  const fatherId = findOrCreatePersonByName(document.getElementById("pFatherName").value, "M");
  const motherId = findOrCreatePersonByName(document.getElementById("pMotherName").value, "F");
  const spouseId = findOrCreatePersonByName(document.getElementById("pSpouseName").value, gender === "M" ? "F" : "M");
  const photo = norm(document.getElementById("pPhotoUrl").value);
  const bio = norm(document.getElementById("pBio").value);

  const id = existingId || findOrCreatePersonByName(name, gender);
  const person = byId(id);
  person.name = name;
  person.gender = gender;
  person.fatherId = fatherId === id ? "" : fatherId;
  person.motherId = motherId === id ? "" : motherId;
  person.spouseId = spouseId === id ? "" : spouseId;
  person.photo = photo;
  person.bio = bio;

  if (spouseId && spouseId !== id && byId(spouseId)) byId(spouseId).spouseId = id;

  const sons = document.getElementById("pSonsInput").value.split(/[،,،\n]+/).map(norm).filter(Boolean);
  const daughters = document.getElementById("pDaughtersInput").value.split(/[،,،\n]+/).map(norm).filter(Boolean);
  sons.forEach(s => {
    const kidId = findOrCreatePersonByName(s, "M");
    const kid = byId(kidId);
    if (gender === "M") kid.fatherId = id; else kid.motherId = id;
  });
  daughters.forEach(d => {
    const kidId = findOrCreatePersonByName(d, "F");
    const kid = byId(kidId);
    if (gender === "M") kid.fatherId = id; else kid.motherId = id;
  });

  state.selectedId = id;
  saveState(existingId ? "تعديل بيانات فرد" : "إضافة فرد وذرية");
  document.getElementById("personModal").close();
});

document.getElementById("btnDeletePerson").addEventListener("click", () => {
  if (state.mode !== "admin") return;
  const id = document.getElementById("pId").value;
  if (!id) return;
  state.people = state.people.filter(p => p.id !== id);
  state.people.forEach(p => {
    if (p.fatherId === id) p.fatherId = "";
    if (p.motherId === id) p.motherId = "";
    if (p.spouseId === id) p.spouseId = "";
  });
  saveState("حذف فرد");
  document.getElementById("personModal").close();
});

document.getElementById("btnWhatsappReq").addEventListener("click", () => {
  const name = norm(document.getElementById("pName").value);
  const phone = (state.owner.whatsapp || "").replace(/[^0-9]/g, "");
  const msg = encodeURIComponent(`السلام عليكم، اقتراح تعديل في شجرة العائلة بخصوص: ${name}`);
  window.open(phone ? `https://wa.me/${phone}?text=${msg}` : `https://wa.me/?text=${msg}`, "_blank", "noopener");
});

document.getElementById("btnParseLocal").addEventListener("click", () => {
  (() => { const cmd = parseFamilyCommand(document.getElementById("smartText").value || ""); pendingDraft = !cmd ? [] : [ ...(cmd.personName ? [{ name: cmd.personName, gender: cmd.gender, role: "primary" }] : []), ...cmd.ancestors.map(a => ({ name: a, gender: "M", role: "ancestor" })), ...(cmd.spouseName ? [{ name: cmd.spouseName, gender: cmd.gender === "M" ? "F" : "M", role: "spouse" }] : []), ...cmd.sons.map(s => ({ name: s, gender: "M", role: "child" })), ...cmd.daughters.map(d => ({ name: d, gender: "F", role: "child" })) ]; })();
  document.getElementById("smartStatus").textContent = `تم استخراج ${pendingDraft.length} عنصر.`;
  renderDraftPreview();
});

document.getElementById("btnParseAI").addEventListener("click", async () => {
  const st = document.getElementById("smartStatus");
  st.textContent = "جاري التحليل...";
  try {
    pendingDraft = await parseWithAI(document.getElementById("smartText").value || "");
    st.textContent = `تم استخراج ${pendingDraft.length} عنصر (راجع قبل الاعتماد).`;
    renderDraftPreview();
  } catch (err) {
    st.textContent = err.message;
  }
});

document.getElementById("btnLoadSample").addEventListener("click", () => {
  document.getElementById("smartText").value = "أحمد بن محمد بن علي، زوجته: فاطمة، أبناؤه: خالد، عبدالله، بناته: سارة";
});

document.getElementById("btnSaveOwner").addEventListener("click", () => {
  state.owner.name = norm(document.getElementById("ownerName").value) || "منشئ السجل";
  state.owner.role = norm(document.getElementById("ownerRole").value);
  state.owner.whatsapp = norm(document.getElementById("ownerWhatsapp").value);
  state.title = norm(document.getElementById("treeTitleInput").value) || "شجرتي";
  state.description = norm(document.getElementById("treeDescInput").value);
  const key = norm(document.getElementById("byokKey").value);
  if (key) localStorage.setItem(BYOK_KEY, key); else localStorage.removeItem(BYOK_KEY);
  saveState("حفظ بيانات المنشئ");
});

document.getElementById("btnResetOwner").addEventListener("click", () => {
  state.owner = structuredClone(DEFAULT_STATE.owner);
  state.title = DEFAULT_STATE.title;
  state.description = DEFAULT_STATE.description;
  saveState("استعادة الافتراضي");
});

["showWomen", "showSpouses", "motionEnabled"].forEach(id => {
  document.getElementById(id).addEventListener("change", e => {
    state.settings[id] = e.target.checked;
    saveState("تحديث إعدادات العرض");
  });
});

document.getElementById("btnExportJson").addEventListener("click", () => {
  const blob = new Blob([JSON.stringify(state, null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "shajar-backup.json";
  a.click();
});

document.getElementById("importJsonFile").addEventListener("change", async e => {
  const file = e.target.files?.[0];
  if (!file) return;
  try {
    const imported = JSON.parse(await file.text());
    if (!Array.isArray(imported.people)) throw new Error("ملف غير صالح");
    state = { ...structuredClone(DEFAULT_STATE), ...imported };
    saveState("استيراد JSON");
  } catch (err) {
    showToast("فشل الاستيراد: " + err.message, false);
  }
});

renderAll();
