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
  if (insightPeriod === "365") {
    const months = new Map();
    const month = new Date(start.slice(0,7) + "-01T00:00:00Z");
    while (month.toISOString().slice(0,7) <= end.slice(0,7)) {
      months.set(month.toISOString().slice(0,7), 0);
      month.setUTCMonth(month.getUTCMonth()+1);
    }
    for (const w of sessions) {
      const key = w.date.slice(0,7);
      months.set(key, months.get(key)+1);
    }
    return [...months].map(([key,count]) => [new Date(key+"-01T00:00:00Z").toLocaleDateString("ru-RU",{month:"short",year:"2-digit",timeZone:"UTC"}),count]);
  }
  const rows = [];
  for (let from = start; from <= end; from = offsetDay(from, 7)) {
    const until = offsetDay(from, 6);
    rows.push([fmt(from).slice(0, 5) + "–" + fmt(until).slice(0, 5),
      sessions.filter(w => w.date >= from && w.date <= until).length]);
  }
  return rows;
}

let chosenLoad;
let trendView = "sessions";

function loadLabel(weight) {
  if (weight === null) return "Вес не указан";
  if (weight === 0) return "Без отягощения";
  return (weight < 0 ? "Противовес " : "") + nk(Math.abs(weight)) + " кг";
}

function signedPercent(value) {
  const rounded = Math.round(value * 10) / 10;
  return (rounded > 0 ? "+" : "") + rounded.toLocaleString("ru-RU") + "%";
}

function monthStart(date, offset = 0) {
  const d = new Date(date.slice(0,7) + "-01T00:00:00Z");
  d.setUTCMonth(d.getUTCMonth() + offset);
  return d.toISOString().slice(0,10);
}

function drawMonthlyProgress(visits, weight, start, end) {
  const byMonth = new Map();
  for (const visit of visits) {
    if (!visit.loads.has(weight)) continue;
    const month = monthStart(visit.date);
    const reps = visit.loads.get(weight);
    const best = byMonth.get(month) || {reps: 0, date: "", count: 0};
    best.count++;
    if (reps > best.reps) {
      best.reps = reps;
      best.date = visit.date;
    }
    byMonth.set(month, best);
  }
  const rows = [];
  for (let month = monthStart(start); month <= end; month = monthStart(month, 1)) {
    const best = byMonth.get(month), prev = byMonth.get(monthStart(month, -1));
    rows.push({month, best, prev});
  }
  const peak = rows.reduce((max,r) => Math.max(max, r.best?.reps || 0), 1);
  const formatMonth = new Intl.DateTimeFormat("ru-RU", {month:"long",year:"numeric",timeZone:"UTC"});
  const lines = rows.reverse().map(({month,best,prev}) => {
    const name = esc(formatMonth.format(new Date(month)));
    if (!best) return '<div class="month-missing"><b>' + name + '</b><span>Нет записи</span></div>';
    const diff = prev ? best.reps - prev.reps : null;
    const growth = prev ? (diff > 0 ? "+" : "") + diff + " повт. · " + signedPercent(100 * diff / prev.reps) : "Нет сравнения";
    const baseline = prev ? "Прошлый месяц · " + prev.reps + " повт. (" + fmt(prev.date) + ")." : "В предыдущем календарном месяце с выбранным весом записей нет.";
    return '<details class="month-row"><summary><span class="month-heading"><b>' + name + '</b><strong>' + best.reps + ' повт.</strong></span>' +
      '<span class="track" aria-hidden="true"><i style="width:' + Math.round(100 * best.reps / peak) + '%"></i></span>' +
      '<span class="month-change">' + growth + '</span></summary><p class="mut">Лучший подход · ' + fmt(best.date) +
      '. Тренировок с таким весом · ' + best.count + '. ' + baseline + '</p></details>';
  });
  $("#repPlot").innerHTML = '<p class="mut">Лучший подход за календарный месяц. Прирост — к предыдущему месяцу при том же весе. Текущий месяц показан по ' +
    esc(fmt(end)) + '.</p>' + lines.join("");
}

function renderRepTrend(visits, monthlyVisits, start, end) {
  const box = $("#repTrend");
  const counts = new Map();
  for (const visit of visits) {
    for (const weight of visit.loads.keys()) counts.set(weight, (counts.get(weight) || 0) + 1);
  }
  const weights = [...counts.keys()].sort((a,b) => (b ?? -Infinity) - (a ?? -Infinity));
  const recent = weights.filter(w => visits.at(-1).loads.has(w));
  const preferred = recent.find(w => counts.get(w) > 1);
  const selected = counts.has(chosenLoad) ? chosenLoad : preferred !== undefined ? preferred : recent[0];
  const options = weights.map((w,i) => '<option value="' + i + '"' + (w === selected ? ' selected' : '') + '>' + loadLabel(w) + '</option>');
  box.innerHTML = '<label class="chart-filter">Вес для сравнения <select id="chartLoad">' + options.join("") + '</select></label>' +
    '<div class="trend-views" role="group" aria-label="График прогресса"><button data-trend="sessions">По тренировкам</button><button data-trend="months">По месяцам</button></div><div id="repPlot"></div>';
  function redraw() {
    const weight = weights[Number($("#chartLoad").value)];
    box.querySelectorAll("[data-trend]").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.trend === trendView)));
    if (trendView === "months") drawMonthlyProgress(monthlyVisits(), weight, start, end);
    else drawRepPlot(visits, weight);
  }
  box.querySelectorAll("[data-trend]").forEach(b => b.onclick = () => {
    trendView = b.dataset.trend;
    redraw();
  });
  $("#chartLoad").onchange = e => {
    chosenLoad = weights[Number(e.target.value)];
    redraw();
  };
  redraw();
}

function drawRepPlot(visits, weight) {
  const points = visits.filter(v => v.loads.has(weight)).map(v => ({date: v.date, reps: v.loads.get(weight)}));
  const base = points[0];
  const plot = $("#repPlot");
  if (points.length === 1) {
    plot.innerHTML = '<strong>' + esc(fmt(base.date)) + ' · ' + base.reps + ' повт.</strong><p class="mut">Первая точка. Процент изменения появится со второй сравнимой тренировкой.</p>';
    return;
  }
  const left = 54, right = 346, top = 13, bottom = 111;
  const firstDay = Date.parse(base.date), lastDay = Date.parse(points.at(-1).date);
  for (const [i,p] of points.entries()) {
    p.pct = 100 * (p.reps - base.reps) / base.reps;
    p.x = left + (right-left) * (lastDay === firstDay ? i / (points.length-1) : (Date.parse(p.date)-firstDay) / (lastDay-firstDay));
  }
  const values = points.map(p => p.pct);
  const min = Math.min(0,...values), max = Math.max(0,...values);
  const low = min === max ? -5 : min, high = min === max ? 5 : max;
  const y = v => bottom - (v-low) * (bottom-top) / (high-low);
  const path = points.map((p,i) => (i ? 'L' : 'M') + p.x + ' ' + y(p.pct)).join(' ');
  const ticks = [high, 0, low].filter(v => v === 0 || Math.abs(y(v)-y(0)) >= 15);
  const uniqueTicks = [...new Set(ticks)];
  const grid = uniqueTicks.map(v => '<g><line x1="' + left + '" x2="' + right + '" y1="' + y(v) + '" y2="' + y(v) + '"/><text x="49" y="' + (y(v)+4) + '" text-anchor="end">' + signedPercent(v) + '</text></g>').join('');
  plot.innerHTML = '<div class="point-controls"><button type="button" class="btn chart-prev" aria-label="Предыдущая тренировка">‹</button><output aria-live="polite"></output><button type="button" class="btn chart-next" aria-label="Следующая тренировка">›</button></div>' +
    '<svg class="trend-plot" viewBox="0 0 360 138" role="img" aria-label="Изменение числа повторений по датам"><g class="plot-grid">' + grid + '</g>' +
    '<path class="plot-line" d="' + path + '"/>' + points.map(p => '<circle class="plot-dot" cx="' + p.x + '" cy="' + y(p.pct) + '" r="2.5"/>').join('') +
    '<circle class="plot-marker" r="5"/><text x="' + left + '" y="133">' + esc(fmt(base.date)) + '</text><text x="' + right + '" y="133" text-anchor="end">' + esc(fmt(points.at(-1).date)) + '</text></svg>' +
    '<p class="mut">За 0% взят лучший подход ' + esc(fmt(base.date)) + ' · ' + base.reps + ' повт. ' + (weight === null ? 'Сравниваются записи без указанного веса.' : 'Во всех точках вес одинаковый.') + '</p>';
  const svg = plot.querySelector("svg"), prev = plot.querySelector(".chart-prev"), next = plot.querySelector(".chart-next");
  let active;
  function select(index) {
    active = index;
    const p = points[index], marker = svg.querySelector(".plot-marker");
    marker.setAttribute("cx", p.x);
    marker.setAttribute("cy", y(p.pct));
    plot.querySelector("output").innerHTML = '<strong>' + signedPercent(p.pct) + '</strong><span>' + esc(fmt(p.date)) + ' · ' + p.reps + ' повт.</span>';
    prev.disabled = index === 0;
    next.disabled = index === points.length-1;
  }
  function selectAtPointer(event) {
    const pos = new DOMPoint(event.clientX,event.clientY).matrixTransform(svg.getScreenCTM().inverse());
    const nearest = points.reduce((best,p,i) => Math.abs(pos.x-p.x) < Math.abs(pos.x-points[best].x) ? i : best, 0);
    if (nearest !== active) select(nearest);
  }
  svg.onpointerdown = e => { svg.setPointerCapture(e.pointerId); selectAtPointer(e); };
  svg.onpointermove = e => { if (e.buttons || e.pointerType === "mouse") selectAtPointer(e); };
  prev.onclick = () => select(active-1);
  next.onclick = () => select(active+1);
  select(points.length-1);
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
    `<details ${key==="up" && items.length<=3?"open":""}><summary>${labels[key]} · ${items.length} (${Math.round(100*items.length/compared)}%)<span class="share-meter" aria-hidden="true"><i style="width:${100*items.length/compared}%"></i></span></summary>${items.join("")}</details>`).join("");
  return '<div class="card progress-overview"><h3>Прогресс за период</h3>' +
    (compared ? '<p class="mut">Сравниваем самый тяжёлый записанный подход упражнения в первой и последней тренировке периода. При одинаковом весе берём максимум повторений. Для противовеса меньший вес означает большую нагрузку. Проценты показывают долю упражнений в каждой группе.</p>' + groups :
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
  if (!f.progress.has(progressCode)) {progressCode = codesByFrequency[0] || ""; chosenLoad = undefined;}
  const rir = f.rirCount ? '<p>Средний RIR · <b>' + (f.rirSum / f.rirCount).toLocaleString("ru-RU", {maximumFractionDigits: 1}) + '</b></p><p class="mut">Упражнений с оценкой последнего подхода · ' + f.rirCount + '</p>' :
    '<p class="mut">В записях за этот период пока нет оценки RIR.</p>';
  box.innerHTML = '<div class="card"><h3>' + esc(fmt(start)) + ' — ' + esc(fmt(end)) + '</h3><div class="metrics">' +
    metric(sessions.length, "Тренировки") + metric(f.sets, "Силовые подходы") + metric(f.reps, "Повторения") +
    '</div>' + compare + '</div>' +
    (codesByFrequency.length ? '<div class="card"><h3><label for="progressCode">Прогресс упражнения</label></h3><select id="progressCode">' +
      codesByFrequency.map(code => '<option value="' + esc(code) + '"' + (code === progressCode ? ' selected' : '') + '>' + esc(byCode(code)?.name || code) + '</option>').join("") +
      '</select><div id="repTrend"></div></div>' : '') +
    progressOverview(f.progress) + '<div class="card"><h3>Частота тренировок</h3>' + measureRows(activityRows(sessions,start,end)) + '</div>' +
    (groups.length ? '<div class="card"><h3>Подходы по группам мышц</h3>' + measureRows(groups) +
      '<p class="mut">Каждый подход отнесён к одной группе из справочника упражнений.</p></div>' : '') +
    '<div class="card"><h3>Запас повторений</h3>' + rir + (f.withTarget ? '<p>Попаданий точно в плановый RIR · <b>' + f.onTarget + ' из ' + f.withTarget + '</b></p>' : '') + '</div>';
  const selector = $("#progressCode");
  // Include full calendar months and a baseline for the first visible month.
  let calendarProgress;
  function showExercise() {
    const monthlyVisits = () => {
      if (!calendarProgress) {
        const since = monthStart(start,-1);
        calendarProgress = exerciseFigures(all.filter(w => w.date >= since)).progress;
      }
      return calendarProgress.get(progressCode) || [];
    };
    renderRepTrend(f.progress.get(progressCode), monthlyVisits, start, end);
  }
  if (selector) showExercise();
  if (selector) selector.onchange = () => {
    progressCode = selector.value;
    chosenLoad = undefined;
    showExercise();
  };
}

document.querySelectorAll("[data-period]").forEach(button => button.onclick = () => {
  insightPeriod = button.dataset.period;
  document.querySelectorAll("[data-period]").forEach(b => b.setAttribute("aria-pressed", String(b === button)));
  renderInsights();
});
