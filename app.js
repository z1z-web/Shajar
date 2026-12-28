const STORAGE_KEY = "sajarah_v2_state";
const BYOK_KEY = "sajarah_byok_gemini";

const DEFAULT_STATE = {
  title: "شجرتي",
  subtitle: "شجرة العائلة التفاعلية",
  description: "تطبيق عائلي مفتوح يسهّل استعراض الأنساب وصلة القرابة وإضافة البيانات بمعاينة واضحة.",
  owner: {
    name: "منشئ الشجرة",
    role: "المشرف على السجل",
    whatsapp: ""
  },
  settings: {
    showWomen: true,
    showSpouses: true,
    motionEnabled: true,
    dir: "down" // down | up
  },
  people: [
    { id: "p1", name: "الجد الأكبر", gender: "M", fatherId: "", motherId: "", spouseId: "p2", bio: "جذر السجل العائلي." },
    { id: "p2", name: "الجدة الكبرى", gender: "F", fatherId: "", motherId: "", spouseId: "p1", bio: "" },
    { id: "p3", name: "أحمد بن الجد الأكبر", gender: "M", fatherId: "p1", motherId: "p2", spouseId: "p4", bio: "" },
    { id: "p4", name: "فاطمة", gender: "F", fatherId: "", motherId: "", spouseId: "p3", bio: "" },
    { id: "p5", name: "خالد بن أحمد", gender: "M", fatherId: "p3", motherId: "p4", spouseId: "", bio: "" },
    { id: "p6", name: "سارة بنت أحمد", gender: "F", fatherId: "p3", motherId: "p4", spouseId: "", bio: "" }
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
    if (undoStack.length > 25) undoStack.shift();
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
  showToast("تم التراجع عن آخر عملية", false);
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

function byId(id) {
  return state.people.find(p => p.id === id) || null;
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

function findRelationship(idA, idB) {
  if (!idA || !idB || idA === idB) return "نفس الشخص";
  const chainA = lineageChain(idA);
  const chainB = lineageChain(idB);
  const mapA = new Map(chainA.map((p, i) => [p.id, i]));
  for (let j = 0; j < chainB.length; j++) {
    const p = chainB[j];
    if (mapA.has(p.id)) {
      const i = mapA.get(p.id);
      state.highlightIds = [...chainA.slice(0, i + 1).map(x => x.id), ...chainB.slice(0, j + 1).map(x => x.id)];
      if (i === 0) return `أصل مباشر لـ ${byId(idA)?.name}`;
      if (j === 0) return `أصل مباشر لـ ${byId(idB)?.name}`;
      if (i === 1 && j === 1) return `أشقاء / إخوة (الجد المشترك: ${p.name})`;
      if (i === 2 && j === 2) return `أبناء عمومة/خؤولة من الدرجة الأولى (الجد المشترك: ${p.name})`;
      return `يشتركان في الجد (${p.name}) — بُعد ${i} و ${j}`;
    }
  }
  return "لا يوجد مسار نسب مباشر مسجل بينهما";
}

function parseLineageLocal(text) {
  const clean = text.replace(/[،,;.]/g, " ").trim();
  const parts = clean.split(/\s+(?:بن|بنت|ابن|ابنة)\s+/i).map(s => s.trim()).filter(Boolean);
  const draft = [];
  for (let i = 0; i < parts.length; i++) {
    const name = parts[i];
    const existing = state.people.find(p => p.name.trim() === name);
    draft.push({
      name,
      gender: i === 0 && /بنت|ابنة/.test(text) ? "F" : "M",
      existingId: existing ? existing.id : "",
      action: existing ? "link" : "create"
    });
  }
  return draft;
}

async function parseWithAI(text) {
  const key = (document.getElementById("byokKey").value || localStorage.getItem(BYOK_KEY) || "").trim();
  if (!key) throw new Error("أدخل مفتاح Gemini API في تبويب المنشئ والإعدادات أولاً.");
  const prompt = `استخرج الأشخاص من النص التالي بصيغة JSON فقط كمصفوفة [{"name":"","gender":"M|F","fatherName":"","bio":""}]: ${text}`;
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(key)}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] })
  });
  if (!res.ok) throw new Error("فشل طلب الذكاء الاصطناعي.");
  const data = await res.json();
  const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text || "[]";
  const match = rawText.match(/\[[\s\S]*\]/);
  const arr = JSON.parse(match ? match[0] : "[]");
  return arr.map(item => {
    const existing = state.people.find(p => p.name.trim() === String(item.name || "").trim());
    return {
      name: String(item.name || "").trim(),
      gender: item.gender === "F" ? "F" : "M",
      fatherName: String(item.fatherName || "").trim(),
      bio: String(item.bio || "").trim(),
      existingId: existing ? existing.id : "",
      action: existing ? "link" : "create"
    };
  }).filter(x => x.name);
}

function visiblePeople() {
  return state.people.filter(p => {
    if (!state.settings.showWomen && p.gender === "F") return false;
    if (!state.settings.showSpouses && p.spouseId && !p.fatherId && !p.motherId) return false;
    return true;
  });
}

function renderTree() {
  const people = visiblePeople();
  const linksLayer = document.getElementById("linksLayer");
  const nodesLayer = document.getElementById("nodesLayer");
  linksLayer.innerHTML = "";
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
    const children = people.filter(c => c.fatherId === id || c.motherId === id);
    if (!state.collapsed.includes(id)) {
      children.forEach(c => queue.push({ id: c.id, depth: depth + 1 }));
    }
  }

  // Add any remaining disconnected people
  people.forEach(p => {
    if (!visited.has(p.id)) {
      if (!levels.has(0)) levels.set(0, []);
      levels.get(0).push(p.id);
    }
  });

  const pos = new Map();
  const maxDepth = Math.max(0, ...levels.keys());
  levels.forEach((ids, depth) => {
    const yDepth = state.settings.dir === "up" ? (maxDepth - depth) : depth;
    const y = 90 + yDepth * 140;
    const step = Math.max(190, 1260 / Math.max(1, ids.length));
    ids.forEach((id, idx) => {
      const x = 120 + idx * step;
      pos.set(id, { x, y });
    });
  });

  const hi = new Set(state.highlightIds || []);
  people.forEach(p => {
    const parentPos = pos.get(p.fatherId) || pos.get(p.motherId);
    const myPos = pos.get(p.id);
    if (parentPos && myPos) {
      const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
      const midY = (parentPos.y + myPos.y) / 2;
      path.setAttribute("d", `M ${parentPos.x} ${parentPos.y + 28} C ${parentPos.x} ${midY}, ${myPos.x} ${midY}, ${myPos.x} ${myPos.y - 28}`);
      path.setAttribute("class", "link-path" + (hi.has(p.id) && (hi.has(p.fatherId) || hi.has(p.motherId)) ? " highlight" : ""));
      linksLayer.appendChild(path);
    }
  });

  pos.forEach((pt, id) => {
    const p = byId(id);
    if (!p) return;
    const g = document.createElementNS("http://www.w3.org/2000/svg", "g");
    g.setAttribute("transform", `translate(${pt.x - 82}, ${pt.y - 28})`);
    g.setAttribute("class", `node-card ${p.gender === "F" ? "female" : ""} ${hi.has(p.id) || state.selectedId === p.id ? "highlight" : ""}`);

    const rect = document.createElementNS("http://www.w3.org/2000/svg", "rect");
    rect.setAttribute("width", "164");
    rect.setAttribute("height", "56");
    rect.setAttribute("class", "node-rect");

    const text = document.createElementNS("http://www.w3.org/2000/svg", "text");
    text.setAttribute("x", "82");
    text.setAttribute("y", "33");
    text.setAttribute("text-anchor", "middle");
    text.setAttribute("font-size", "14");
    text.setAttribute("font-weight", "700");
    text.textContent = p.name;

    g.append(rect, text);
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
    bar.innerHTML = '<span class="muted">لا يوجد شخص محدد.</span>';
    return;
  }
  bar.innerHTML = '<strong>مسار الجد الأكبر:</strong> ' + chain.map((p, i) =>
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
      <strong>${p.name}</strong>
      <div class="muted">${p.gender === "F" ? "أنثى" : "ذكر"}</div>
      <p class="muted">${p.bio || "لا توجد سيرة مسجلة."}</p>
    </div>
  `).join("");
  grid.querySelectorAll("[data-open]").forEach(card => {
    card.addEventListener("click", () => openPersonModal(card.dataset.open));
  });
}

function renderSelects() {
  const opts = '<option value="">— لا يوجد —</option>' + state.people.map(p => `<option value="${p.id}">${p.name}</option>`).join("");
  document.getElementById("pFather").innerHTML = opts;
  document.getElementById("pMother").innerHTML = opts;
  document.getElementById("pSpouse").innerHTML = opts;
  const relOpts = state.people.map(p => `<option value="${p.id}">${p.name}</option>`).join("");
  const relA = document.getElementById("relA");
  const relB = document.getElementById("relB");
  const prevA = relA.value;
  const prevB = relB.value;
  relA.innerHTML = relOpts;
  relB.innerHTML = relOpts;
  if (prevA) relA.value = prevA;
  if (prevB) relB.value = prevB;
}

function renderOwnerAndSettings() {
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

  document.getElementById("historyLog").innerHTML = (state.history || [])
    .map(h => `<div>• ${h.at} — ${h.label}</div>`).join("");
}

function renderAll() {
  renderSelects();
  renderOwnerAndSettings();
  renderTree();
  renderLineageBar();
  renderPeople();
}

function openPersonModal(id = "") {
  const modal = document.getElementById("personModal");
  const p = byId(id);
  document.getElementById("modalTitle").textContent = p ? "تعديل بيانات الشخص" : "إضافة شخص جديد";
  document.getElementById("pId").value = p ? p.id : "";
  document.getElementById("pName").value = p ? p.name : "";
  document.getElementById("pGender").value = p ? p.gender : "M";
  document.getElementById("pFather").value = p ? p.fatherId || "" : "";
  document.getElementById("pMother").value = p ? p.motherId || "" : "";
  document.getElementById("pSpouse").value = p ? p.spouseId || "" : "";
  document.getElementById("pBio").value = p ? p.bio || "" : "";
  document.getElementById("btnDeletePerson").classList.toggle("hidden", !p);
  const chain = p ? lineageChain(p.id).map(x => x.name).join(" ← ") : "";
  document.getElementById("modalLineage").textContent = chain ? `النسب: ${chain}` : "شخص جديد";
  modal.showModal();
}

function renderDraftPreview() {
  const box = document.getElementById("previewBox");
  if (!pendingDraft.length) {
    box.classList.add("hidden");
    return;
  }
  box.classList.remove("hidden");
  box.innerHTML = `
    <strong>معاينة قبل الاعتماد:</strong>
    ${pendingDraft.map((d, i) => `
      <div class="toolbar">
        <input class="input" style="max-width:220px" value="${d.name}" data-dname="${i}" />
        <select class="select" data-daction="${i}">
          <option value="create" ${d.action === "create" ? "selected" : ""}>إنشاء جديد</option>
          <option value="link" ${d.action === "link" ? "selected" : ""}>ربط بموجود</option>
        </select>
      </div>
    `).join("")}
    <button id="btnCommitDraft" class="btn primary">اعتماد الكل وبناء النسب</button>
  `;
  box.querySelectorAll("[data-dname]").forEach(inp => inp.addEventListener("input", e => {
    pendingDraft[e.target.dataset.dname].name = e.target.value;
  }));
  box.querySelectorAll("[data-daction]").forEach(sel => sel.addEventListener("change", e => {
    pendingDraft[e.target.dataset.daction].action = e.target.value;
  }));
  document.getElementById("btnCommitDraft").addEventListener("click", () => {
    let parentId = "";
    for (let i = pendingDraft.length - 1; i >= 0; i--) {
      const d = pendingDraft[i];
      let person = d.action === "link" ? state.people.find(x => x.name.trim() === d.name.trim()) : null;
      if (!person) {
        person = {
          id: "p_" + Date.now() + "_" + i,
          name: d.name.trim(),
          gender: d.gender || "M",
          fatherId: "",
          motherId: "",
          spouseId: "",
          bio: d.bio || ""
        };
        state.people.push(person);
      }
      if (parentId && !byId(parentId).fatherId) {
        byId(parentId).fatherId = person.id;
      }
      parentId = person.id;
    }
    pendingDraft = [];
    box.classList.add("hidden");
    saveState("اعتماد إضافة ذكية");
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

document.getElementById("btnUndo").addEventListener("click", undo);
document.getElementById("btnRedo").addEventListener("click", redo);
document.getElementById("toastUndo").addEventListener("click", undo);
document.getElementById("btnPresentation").addEventListener("click", () => document.body.classList.toggle("presentation"));

document.getElementById("btnDir").addEventListener("click", () => {
  state.settings.dir = state.settings.dir === "down" ? "up" : "down";
  saveState("تغيير اتجاه الشجرة");
});
document.getElementById("btnExpandAll").addEventListener("click", () => { state.collapsed = []; saveState("فتح كل الفروع"); });
document.getElementById("btnCollapseAll").addEventListener("click", () => {
  state.collapsed = state.people.map(p => p.id);
  saveState("طي الفروع");
});
document.getElementById("btnRoot").addEventListener("click", () => {
  const chain = lineageChain(state.selectedId);
  const root = chain[chain.length - 1] || state.people[0];
  if (root) {
    state.selectedId = root.id;
    state.highlightIds = lineageChain(root.id).map(x => x.id);
    renderLineageBar();
    renderTree();
  }
});

document.getElementById("btnRel").addEventListener("click", () => {
  const res = findRelationship(document.getElementById("relA").value, document.getElementById("relB").value);
  const banner = document.getElementById("relBanner");
  banner.textContent = `صلة القرابة: ${res}`;
  banner.classList.remove("hidden");
  renderTree();
});

document.getElementById("btnZoomIn").addEventListener("click", () => { zoom = Math.min(2.2, zoom + 0.15); renderTree(); });
document.getElementById("btnZoomOut").addEventListener("click", () => { zoom = Math.max(0.45, zoom - 0.15); renderTree(); });
document.getElementById("btnZoomReset").addEventListener("click", () => { zoom = 1; pan = { x: 0, y: 0 }; renderTree(); });

const svg = document.getElementById("treeSvg");
svg.addEventListener("pointerdown", e => { if (e.target === svg) { dragging = true; dragStart = { x: e.clientX - pan.x, y: e.clientY - pan.y }; } });
window.addEventListener("pointermove", e => { if (!dragging) return; pan = { x: e.clientX - dragStart.x, y: e.clientY - dragStart.y }; renderTree(); });
window.addEventListener("pointerup", () => { dragging = false; });

document.getElementById("searchInput").addEventListener("input", renderPeople);
document.getElementById("btnAddPerson").addEventListener("click", () => openPersonModal(""));
document.getElementById("closeModal").addEventListener("click", () => document.getElementById("personModal").close());

document.getElementById("personForm").addEventListener("submit", e => {
  e.preventDefault();
  const id = document.getElementById("pId").value;
  const payload = {
    id: id || "p_" + Date.now(),
    name: document.getElementById("pName").value.trim(),
    gender: document.getElementById("pGender").value,
    fatherId: document.getElementById("pFather").value,
    motherId: document.getElementById("pMother").value,
    spouseId: document.getElementById("pSpouse").value,
    bio: document.getElementById("pBio").value.trim()
  };
  if (id) {
    state.people = state.people.map(p => p.id === id ? payload : p);
    saveState("تعديل بيانات شخص");
  } else {
    state.people.push(payload);
    saveState("إضافة شخص");
  }
  document.getElementById("personModal").close();
});

document.getElementById("btnDeletePerson").addEventListener("click", () => {
  const id = document.getElementById("pId").value;
  if (!id) return;
  state.people = state.people.filter(p => p.id !== id);
  saveState("حذف شخص");
  document.getElementById("personModal").close();
});

document.getElementById("btnWhatsappReq").addEventListener("click", () => {
  const name = document.getElementById("pName").value.trim();
  const phone = (state.owner.whatsapp || "").replace(/[^0-9]/g, "");
  const msg = encodeURIComponent(`السلام عليكم، طلب تعديل في شجرة العائلة بخصوص: ${name}`);
  const url = phone ? `https://wa.me/${phone}?text=${msg}` : `https://wa.me/?text=${msg}`;
  window.open(url, "_blank", "noopener");
});

document.getElementById("btnParseLocal").addEventListener("click", () => {
  pendingDraft = parseLineageLocal(document.getElementById("smartText").value || "");
  document.getElementById("smartStatus").textContent = `تم استخراج ${pendingDraft.length} اسم محلياً.`;
  renderDraftPreview();
});

document.getElementById("btnParseAI").addEventListener("click", async () => {
  const status = document.getElementById("smartStatus");
  status.textContent = "جاري التحليل عبر Gemini...";
  try {
    pendingDraft = await parseWithAI(document.getElementById("smartText").value || "");
    status.textContent = `تم استخراج ${pendingDraft.length} اسم عبر AI (راجعها قبل الاعتماد).`;
    renderDraftPreview();
  } catch (err) {
    status.textContent = err.message;
  }
});

document.getElementById("btnLoadSample").addEventListener("click", () => {
  document.getElementById("smartText").value = "سلمان بن عبدالله بن محمد بن علي";
});

document.getElementById("btnSaveOwner").addEventListener("click", () => {
  state.owner.name = document.getElementById("ownerName").value.trim() || "منشئ الشجرة";
  state.owner.role = document.getElementById("ownerRole").value.trim();
  state.owner.whatsapp = document.getElementById("ownerWhatsapp").value.trim();
  state.title = document.getElementById("treeTitleInput").value.trim() || "شجرتي";
  state.description = document.getElementById("treeDescInput").value.trim();
  const key = document.getElementById("byokKey").value.trim();
  if (key) localStorage.setItem(BYOK_KEY, key);
  else localStorage.removeItem(BYOK_KEY);
  saveState("حفظ بيانات المنشئ والإعدادات");
});

document.getElementById("btnResetOwner").addEventListener("click", () => {
  state.owner = structuredClone(DEFAULT_STATE.owner);
  state.title = DEFAULT_STATE.title;
  state.description = DEFAULT_STATE.description;
  saveState("إعادة بيانات المنشئ للافتراضي");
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
  a.download = "sajarah-backup.json";
  a.click();
});

document.getElementById("importJsonFile").addEventListener("change", async e => {
  const file = e.target.files?.[0];
  if (!file) return;
  try {
    const imported = JSON.parse(await file.text());
    if (!Array.isArray(imported.people)) throw new Error("ملف غير صالح");
    state = { ...structuredClone(DEFAULT_STATE), ...imported };
    saveState("استيراد نسخة احتياطية JSON");
  } catch (err) {
    showToast("فشل الاستيراد: " + err.message, false);
  }
});

renderAll();
