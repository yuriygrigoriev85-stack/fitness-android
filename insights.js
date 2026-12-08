"use strict";

let insightPeriod = "28";
let progressCode = "";
const dayMillis = 86400000;

function offsetDay(iso, days) {
  return new Date(Date.parse(iso + "T00:00:00Z") + days * dayMillis).toISOString().slice(0, 10);
}

function confirmedSessions(end) {
  return sortedIds().reverse().map(id => workouts[id]).filter(w =>
    !w.prov && /^\d{4}-\d{2}-\d{2}$/.test(w.date) && w.date <= end &&
    (w.entries || []).some(e => !e.fromPlan && !e.skipped && (e.sets || []).some(value => {
      const set = parseSet(value);
      return set.free || Number(set.r) > 0;
    }))
  );
}

function recordedRir(value) {
  if (value == null || String(value).trim() === "") return null;
  const n = Number(value);
  return Number.isInteger(n) && n >= 0 ? n : null;
}

function exerciseFigures(sessions) {
  const groups = new Map(), progress = new Map();
  let sets = 0, reps = 0, rirCount = 0, rirSum = 0, withTarget = 0, onTarget = 0;
  for (const w of sessions) {
    // Collect all entries of the same exercise once per visit.
    const visit = new Map();
    for (const e of w.entries) {
      if (e.fromPlan || e.skipped || !usesRir(e)) continue;
      const parsed = (e.sets || []).map(parseSet).filter(p => Number.isInteger(Number(p.r)) && Number(p.r) > 0);
      if (!parsed.length) continue;
      const rir = recordedRir(e.rir);
      if (rir !== null) {
        rirCount++;
        rirSum += rir;
        const target = recordedRir(e.plan?.rir);
        if (target !== null) {
          withTarget++;
          if (rir === target) onTarget++;
        }
      }
      // A total explicitly logged for several sets cannot describe a single best set.
      if (parsed.length === 1 && e.plan?.sets > 1 && /суммарно/i.test(e.plan.reps) && parsed[0].w === "") {
        reps += Number(parsed[0].r);
        continue;
      }
      const group = byCode(e.code)?.group || "Без группы";
      groups.set(group, (groups.get(group) || 0) + parsed.length);
      sets += parsed.length;
      if (!visit.has(e.code)) visit.set(e.code, new Map());
      const loads = visit.get(e.code);
      for (const p of parsed) {
        const n = Number(p.r);
        reps += n;
        const weight = p.w === "" ? null : Number(String(p.w).replace(",", "."));
        loads.set(weight, Math.max(loads.get(weight) || 0, n));
      }
    }
    for (const [code, loads] of visit) {
      if (!progress.has(code)) progress.set(code, []);
      progress.get(code).push({date: w.date, loads});
    }
  }
  return {sets, reps, groups, progress, rirCount, rirSum, withTarget, onTarget};
}

function measureRows(rows) {
  const max = rows.reduce((largest, row) => Math.max(largest, row[1]), 1);
  return '<div class="measures">' + rows.map(([label, count]) =>
    '<div class="measure"><span>' + esc(label) + '</span><div class="track" aria-hidden="true"><i style="width:' +
    Math.round(100 * count / max) + '%"></i></div><b>' + count + '</b></div>'
  ).join("") + '</div>';
}

function activityRows(sessions, start, end) {
  if (insightPeriod === "all") {
    const years = new Map();
    for (const w of sessions) {
      const year = w.date.slice(0, 4);
      years.set(year, (years.get(year) || 0) + 1);
    }
    return [...years];
  }
  const rows = [];
  for (let from = start; from <= end; from = offsetDay(from, 7)) {
    const until = offsetDay(from, 6);
    rows.push([fmt(from).slice(0, 5) + "–" + fmt(until).slice(0, 5),
      sessions.filter(w => w.date >= from && w.date <= until).length]);
  }
  return rows;
}

function showRepTrend(visits) {
  const latest = visits[visits.length - 1];
  // Prefer a weight actually repeated in an earlier visit. Among comparable
  // weights use the heaviest external load or the least assistance.
  const loads = [...latest.loads.keys()].sort((a,b) => (b ?? -Infinity) - (a ?? -Infinity));
  const weight = loads.find(key => visits.slice(0, -1).some(v => v.loads.has(key)));
  const selected = weight === undefined ? loads[0] : weight;
  const points = visits.filter(v => v.loads.has(selected)).slice(-6);
  const label = selected === null ? "Вес не указан" : selected < 0 ? "Противовес " + nk(-selected) + " кг" : selected === 0 ? "Без отягощения" : nk(selected) + " кг";
  const delta = points.length > 1 ? points.at(-1).loads.get(selected) - points[0].loads.get(selected) : null;
  const change = delta === null ? "Пока одна запись с таким весом." :
    "Изменение от первой до последней точки: " + (delta > 0 ? "+" : "") + delta + " повт.";
  return '<strong>' + label + '</strong><p class="mut">Максимум повторений в одном подходе за тренировку. ' +
    change + '</p>' + measureRows(points.map(v => [fmt(v.date), v.loads.get(selected)]));
}

function strongestRecordedSet(visit) {
  const weights = [...visit.loads.keys()].filter(w => w !== null);
  if (!weights.length) return null;
  const weight = Math.max(...weights);
  return {weight, reps: visit.loads.get(weight)};
}

function progressOverview(progress) {
  const buckets = {up: [], same: [], down: [], mixed: []};
  let compared = 0;
  for (const [code, visits] of progress) {
    if (visits.length < 2) continue;
    const first = visits[0], last = visits.at(-1);
    const a = strongestRecordedSet(first), b = strongestRecordedSet(last);
    if (!a || !b || (a.weight < 0) !== (b.weight < 0)) continue;
    const weightDiff = b.weight - a.weight, repDiff = b.reps - a.reps;
    let group = "mixed";
    if (!weightDiff && !repDiff) group = "same";
    else if (weightDiff >= 0 && repDiff >= 0) group = "up";
    else if (weightDiff <= 0 && repDiff <= 0) group = "down";
    const load = x => (x.weight < 0 ? "противовес " : "") + nk(Math.abs(x.weight)) + " кг × " + x.reps;
    buckets[group].push(`<div class="progress-line"><b>${esc(byCode(code)?.name || code)}</b>
      <span>${load(a)} → ${load(b)}</span><small>${esc(fmt(first.date))} → ${esc(fmt(last.date))}</small></div>`);
    compared++;
  }
  const labels = {up:"Вырос результат", same:"Без изменений", down:"Снизился результат", mixed:"Вес и повторы изменились в разные стороны"};
  const groups = Object.entries(buckets).filter(([,items]) => items.length).map(([key,items]) =>
    `<details ${key==="up" && items.length<=3?"open":""}><summary>${labels[key]} · ${items.length}</summary>${items.join("")}</details>`).join("");
  return '<div class="card progress-overview"><h3>Прогресс за период</h3>' +
    (compared ? '<p class="mut">Сравниваем самый тяжёлый записанный подход упражнения в первой и последней тренировке периода. При одинаковом весе берём максимум повторений. Для противовеса меньший вес означает большую нагрузку.</p>' + groups :
    '<p class="mut">Для сравнения нужны две тренировки с записанным весом и повторениями одного упражнения за выбранный период.</p>') + '</div>';
}

function renderInsights() {
  const end = today();
  const all = confirmedSessions(end);
  const start = insightPeriod === "all" ? all[0]?.date || end : offsetDay(end, 1 - Number(insightPeriod));
  const sessions = all.filter(w => w.date >= start);
  const box = $("#insightsBody");
  if (!sessions.length) {
    box.innerHTML = '<div class="card"><h3>Пока нет завершённых тренировок за этот период</h3><p class="mut">После сохранения тренировки здесь появятся её результаты.</p></div>';
    return;
  }
  const f = exerciseFigures(sessions);
  const metric = (n, label) => '<div><strong>' + n.toLocaleString("ru-RU") + '</strong><span>' + label + '</span></div>';
  let compare = "";
  if (insightPeriod !== "all") {
    const previousStart = offsetDay(start, -Number(insightPeriod));
    const previous = all.filter(w => w.date >= previousStart && w.date < start).length;
    compare = '<p class="mut">Тренировок за предыдущие ' + insightPeriod + ' дн. · ' + previous + '</p>';
  }
  const groups = [...f.groups].sort((a,b) => b[1] - a[1]);
  const codesByFrequency = [...f.progress.keys()].sort((a,b) => f.progress.get(b).length - f.progress.get(a).length);
  if (!f.progress.has(progressCode)) progressCode = codesByFrequency[0] || "";
  const rir = f.rirCount ? '<p>Средний RIR · <b>' + (f.rirSum / f.rirCount).toLocaleString("ru-RU", {maximumFractionDigits: 1}) + '</b></p><p class="mut">Упражнений с оценкой последнего подхода · ' + f.rirCount + '</p>' :
    '<p class="mut">В записях за этот период пока нет оценки RIR.</p>';
  box.innerHTML = '<div class="card"><h3>' + esc(fmt(start)) + ' — ' + esc(fmt(end)) + '</h3><div class="metrics">' +
    metric(sessions.length, "Тренировки") + metric(f.sets, "Силовые подходы") + metric(f.reps, "Повторения") +
    '</div>' + compare + '</div>' + progressOverview(f.progress) + '<div class="card"><h3>Частота тренировок</h3>' + measureRows(activityRows(sessions, start, end)) + '</div>' +
    (codesByFrequency.length ? '<div class="card"><h3><label for="progressCode">Прогресс упражнения</label></h3><select id="progressCode">' +
      codesByFrequency.map(code => '<option value="' + esc(code) + '"' + (code === progressCode ? ' selected' : '') + '>' + esc(byCode(code)?.name || code) + '</option>').join("") +
      '</select><div id="repTrend">' + showRepTrend(f.progress.get(progressCode)) + '</div></div>' : '') +
    (groups.length ? '<div class="card"><h3>Подходы по группам мышц</h3>' + measureRows(groups) +
      '<p class="mut">Каждый подход отнесён к одной группе из справочника упражнений.</p></div>' : '') +
    '<div class="card"><h3>Запас повторений</h3>' + rir + (f.withTarget ? '<p>Попаданий точно в плановый RIR · <b>' + f.onTarget + ' из ' + f.withTarget + '</b></p>' : '') + '</div>';
  const selector = $("#progressCode");
  if (selector) selector.onchange = () => {
    progressCode = selector.value;
    $("#repTrend").innerHTML = showRepTrend(f.progress.get(progressCode));
  };
}

document.querySelectorAll("[data-period]").forEach(button => button.onclick = () => {
  insightPeriod = button.dataset.period;
  document.querySelectorAll("[data-period]").forEach(b => b.setAttribute("aria-pressed", String(b === button)));
  renderInsights();
});
