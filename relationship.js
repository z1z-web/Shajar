function findRelation(people, idA, idB) {
  const byId = new Map(people.map(p => [p.id, p]));
  const a = byId.get(idA);
  const b = byId.get(idB);
  if (!a || !b) return { text: "اختر شخصين.", ids: [] };
  if (a.id === b.id) return { text: `الشخص نفسه: ${a.name}`, ids: [a.id] };

  if (a.spouseId === b.id || b.spouseId === a.id) {
    return { text: `${a.name} زوج/زوجة ${b.name}`, ids: [a.id, b.id] };
  }
  if (b.fatherId === a.id) return { text: `${a.name} هو الأب المباشر لـ ${b.name}`, ids: [a.id, b.id] };
  if (b.motherId === a.id) return { text: `${a.name} هي الأم المباشرة لـ ${b.name}`, ids: [a.id, b.id] };
  if (a.fatherId === b.id) return { text: `${a.name} هو الابن المباشر لـ ${b.name}`, ids: [a.id, b.id] };
  if (a.motherId === b.id) return { text: `${a.name} هي الابنة المباشرة لـ ${b.name}`, ids: [a.id, b.id] };

  const bfsAncestors = (startId) => {
    const dist = new Map([[startId, 0]]);
    const q = [startId];
    while (q.length) {
      const cur = q.shift();
      const p = byId.get(cur);
      if (!p) continue;
      for (const pid of [p.fatherId, p.motherId]) {
        if (pid && !dist.has(pid)) {
          dist.set(pid, dist.get(cur) + 1);
          q.push(pid);
        }
      }
    }
    return dist;
  };

  const ancA = bfsAncestors(a.id);
  const ancB = bfsAncestors(b.id);

  let best = null;
  for (const [cid, dA] of ancA.entries()) {
    if (ancB.has(cid)) {
      const dB = ancB.get(cid);
      const score = dA + dB;
      if (!best || score < best.score) best = { cid, dA, dB, score };
    }
  }

  if (!best) return { text: "لا يوجد نسب مشترك مسجل بينهما.", ids: [a.id, b.id] };

  const common = byId.get(best.cid);
  const ids = new Set([best.cid]);
  let cur = a.id;
  while (cur && cur !== best.cid) { ids.add(cur); cur = byId.get(cur)?.fatherId || byId.get(cur)?.motherId; }
  cur = b.id;
  while (cur && cur !== best.cid) { ids.add(cur); cur = byId.get(cur)?.fatherId || byId.get(cur)?.motherId; }

  if (best.dA === 0 && best.dB === 2) {
    return { text: `${a.name} هو ${a.gender === "F" ? "الجدة" : "الجد"} لـ ${b.name}`, ids: [...ids] };
  }
  if (best.dB === 0 && best.dA === 2) {
    return { text: `${a.name} هو ${a.gender === "F" ? "الحفيدة" : "الحفيد"} لـ ${b.name}`, ids: [...ids] };
  }
  if (best.dA === 1 && best.dB === 1) {
    const sameFather = a.fatherId && a.fatherId === b.fatherId;
    const sameMother = a.motherId && a.motherId === b.motherId;
    const kind = sameFather && sameMother ? "أشقاء" : sameFather ? "إخوة لأب" : "إخوة لأم";
    return { text: `${a.name} و ${b.name} (${kind} — الوالد المشترك: ${common.name})`, ids: [...ids] };
  }
  if (best.dA === 2 && best.dB === 2) {
    const kind = common.gender === "F" ? "أبناء خالة/خال" : "أبناء عم/عمة";
    return { text: `${a.name} و ${b.name} (${kind} — الجد المشترك: ${common.name})`, ids: [...ids] };
  }
  return {
    text: `يشتركان في ${common.name} (بُعد ${a.name}: ${best.dA}، بُعد ${b.name}: ${best.dB})`,
    ids: [...ids]
  };
}

function parseFamilyCommand(input) {
  const text = (input || "").replace(/\s+/g, " ").trim();
  if (!text) return null;

  const sons = [];
  const daughters = [];
  const sonsMatch = text.match(/(?:أبناؤه|ابناؤه|أولاده|ذريته)\s*[:：]\s*([^،؛.]+)/i);
  const daughtersMatch = text.match(/(?:بناته|بناتها)\s*[:：]\s*([^،؛.]+)/i);
  if (sonsMatch) sons.push(...sonsMatch[1].split(/[،, و]+/).map(s => s.trim()).filter(Boolean));
  if (daughtersMatch) daughters.push(...daughtersMatch[1].split(/[،, و]+/).map(s => s.trim()).filter(Boolean));

  const spouseMatch = text.match(/(?:زوجته|زوجها|قرينته|قرينه)\s*[:：]?\s*([^،؛.]+)/i);
  const spouseName = spouseMatch ? spouseMatch[1].trim() : "";

  const base = text
    .replace(/(?:،|;|\.)?\s*(?:أبناؤه|ابناؤه|أولاده|ذريته|بناته|بناتها|زوجته|زوجها|قرينته|قرينه)\s*[:：]?.*$/i, "")
    .trim();

  const chain = base.split(/\s+(?:بن|بنت|ابن|ابنة)\s+/i).map(s => s.trim()).filter(Boolean);
  return {
    personName: chain[0] || "",
    gender: /^(?:بنت|ابنة)/i.test(base) ? "F" : "M",
    ancestors: chain.slice(1),
    spouseName,
    sons,
    daughters
  };
}
