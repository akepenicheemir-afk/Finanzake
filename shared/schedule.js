/* Finanzake · calendario de pagos compartido entre la app (navegador) y el servidor (avisos).
   Trabaja con fechas ISO (AAAA-MM-DD) y con el estado de la app tal como se guarda.
   Se carga como <script> en el navegador y con `import` en Node; deja todo en globalThis.FZSchedule. */
(function (g) {
  'use strict';

  const pad = n => String(n).padStart(2, '0');
  const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const parse = s => { const [y, m, d] = String(s).split('-').map(Number); return new Date(y, (m || 1) - 1, d || 1); };
  const daysIn = (y, m0) => new Date(y, m0 + 1, 0).getDate();
  const withDay = (y, m0, day) => { const b = new Date(y, m0, 1); const Y = b.getFullYear(), M = b.getMonth(); return new Date(Y, M, Math.min(Math.max(1, day), daysIn(Y, M))); };
  const addDays = (s, n) => { const d = parse(s); d.setDate(d.getDate() + n); return iso(d); };
  const diffDays = (a, b) => Math.round((parse(b) - parse(a)) / 86400000);

  const FREQ = {
    diario: { label: 'Diario', every: 'cada día', ppy: 365 },
    semanal: { label: 'Semanal', every: 'cada semana', ppy: 52 },
    quincenal: { label: 'Quincenal', every: 'cada quincena', ppy: 24 },
    mensual: { label: 'Mensual', every: 'cada mes', ppy: 12 },
    bimestral: { label: 'Bimestral', every: 'cada dos meses', ppy: 6 },
  };
  const freqOf = x => (x && FREQ[x.freq] ? x.freq : 'mensual');

  /** Días del mes en que toca un pago mensual, quincenal o bimestral. */
  function monthDays(freq, anchor, y, m0) {
    const a = parse(anchor);
    const last = daysIn(y, m0);
    const day = a.getDate();
    if (freq === 'bimestral') {
      const months = (y - a.getFullYear()) * 12 + (m0 - a.getMonth());
      return months % 2 === 0 ? [Math.min(day, last)] : [];
    }
    if (freq === 'quincenal') {
      const d1 = day <= 15 ? day : day - 15;
      const d2 = d1 + 15 >= 30 ? last : d1 + 15; // la segunda quincena cae a fin de mes
      return [...new Set([Math.min(d1, last), Math.min(d2, last)])].sort((x, z) => x - z);
    }
    return [Math.min(day, last)];
  }

  /** Fechas en que toca un calendario {freq, anchor} entre `from` y `to` (inclusive). */
  function occurrences(sched, from, to, max = 500) {
    const anchor = sched && sched.anchor;
    if (!anchor) return [];
    const freq = freqOf(sched);
    const start = from > anchor ? from : anchor;
    if (start > to) return [];
    const out = [];
    if (freq === 'diario' || freq === 'semanal') {
      const step = freq === 'diario' ? 1 : 7;
      const a = parse(anchor);
      let k = Math.ceil(diffDays(anchor, start) / step);
      for (;;) {
        const d = new Date(a.getFullYear(), a.getMonth(), a.getDate() + k * step);
        const v = iso(d);
        if (v > to || out.length >= max) break;
        out.push(v);
        k++;
      }
      return out;
    }
    const s = parse(start);
    let y = s.getFullYear(), m = s.getMonth();
    while (out.length < max) {
      for (const day of monthDays(freq, anchor, y, m)) {
        const v = iso(new Date(y, m, day));
        if (v >= start && v <= to && out.length < max) out.push(v);
      }
      m++; if (m > 11) { m = 0; y++; }
      if (iso(new Date(y, m, 1)) > to) break;
    }
    return out;
  }
  const next = (sched, from) => occurrences(sched, from, addDays(from, 800), 1)[0] || null;
  const prev = (sched, before) => occurrences(sched, addDays(before, -800), addDays(before, -1)).pop() || null;
  /** Las siguientes n fechas a partir de `from`. */
  const upcoming = (sched, from, n) => occurrences(sched, from, addDays(from, Math.max(800, n * 70)), n);

  /* ---------- tarjetas ---------- */
  /** Último corte en o antes de `today`. */
  function lastCut(card, today) {
    const t = parse(today);
    let d = withDay(t.getFullYear(), t.getMonth(), +card.cutDay || 1);
    if (iso(d) > today) d = withDay(t.getFullYear(), t.getMonth() - 1, +card.cutDay || 1);
    return iso(d);
  }
  function nextCut(card, today) {
    const c = parse(lastCut(card, today));
    return iso(withDay(c.getFullYear(), c.getMonth() + 1, +card.cutDay || 1));
  }
  /** Fecha límite de pago que corresponde a un corte. */
  function dueAfterCut(card, cut) {
    const c = parse(cut);
    let d = withDay(c.getFullYear(), c.getMonth(), +card.payDay || 1);
    if (iso(d) <= cut) d = withDay(c.getFullYear(), c.getMonth() + 1, +card.payDay || 1);
    return iso(d);
  }
  /** Estado de cuenta vigente: el del corte más reciente ya registrado. */
  const statementFor = (card, today) => (card.statements || [])
    .filter(s => s && s.cutDate <= today)
    .sort((a, b) => b.cutDate.localeCompare(a.cutDate))[0] || null;
  /** Pagos a una tarjeta o préstamo después de una fecha. */
  const paidTo = (state, ref, after, upTo) => (state.transactions || [])
    .filter(t => t.to === ref && t.date > after && (!upTo || t.date <= upTo))
    .reduce((s, t) => s + (+t.amount || 0), 0);

  /* ---------- préstamos ---------- */
  /** Calendario de un préstamo; los antiguos (solo día de pago) se convierten a mensual. */
  function loanSchedule(l) {
    if (l.anchor) return { freq: freqOf(l), anchor: l.anchor };
    const since = l.since || '2000-01-01';
    const s = parse(since);
    let d = withDay(s.getFullYear(), s.getMonth(), +l.payDay || 1);
    if (iso(d) < since) d = withDay(s.getFullYear(), s.getMonth() + 1, +l.payDay || 1);
    return { freq: 'mensual', anchor: iso(d) };
  }
  /** Días antes del pago en que ya se considera "por pagar". */
  const lookahead = (freq, soon) => (freq === 'diario' ? 0 : freq === 'semanal' ? Math.min(1, soon) : soon);

  /* ---------- lo que hay que atender ---------- */
  /** Lista de pendientes: cortes sin registrar, pagos de tarjeta, préstamos y fijos que tocan. */
  function pending(state, today, opts = {}) {
    const soon = opts.soonDays ?? 3;
    const out = [];

    for (const c of state.cards || []) {
      if (!(+c.cutDay)) continue;
      const cut = lastCut(c, today);
      const st = statementFor(c, today);
      const hasDebt = c.currentDebt === undefined || +c.currentDebt > 0.5;
      if ((!st || st.cutDate < cut) && hasDebt && !(c.since && cut < c.since)) {
        out.push({ kind: 'corte', id: c.id, name: c.name, date: cut, due: dueAfterCut(c, cut), key: `corte:${c.id}:${cut}` });
        continue;
      }
      if (!st) continue;
      const paid = paidTo(state, 'card:' + c.id, st.cutDate, today);
      const restAll = Math.max(0, (+st.noInterest || 0) - paid);
      const restMin = Math.max(0, (+st.minimum || 0) - paid);
      const days = diffDays(today, st.dueDate);
      // ya vencido: solo es pendiente si falta el mínimo (si se cubrió, no hay atraso; solo intereses)
      if (restAll > 0.5 && days <= soon && days >= -20 && (days >= 0 || restMin > 0.5)) {
        out.push({ kind: 'tarjeta', id: c.id, name: c.name, date: st.dueDate, days, restMin, restAll, key: `tarjeta:${c.id}:${st.dueDate}` });
      }
    }

    for (const l of state.loans || []) {
      if (l.paidOff) continue;
      const sched = loanSchedule(l);
      const horizon = addDays(today, lookahead(sched.freq, soon));
      const d = occurrences(sched, addDays(today, -45), horizon).pop();
      if (!d) continue;
      const p = prev(sched, d) || addDays(d, -31);
      const paid = paidTo(state, 'loan:' + l.id, p, today);
      if (paid < (+l.payment || 0) * 0.99) {
        out.push({ kind: 'prestamo', id: l.id, name: l.name, date: d, days: diffDays(today, d), amount: Math.max(0, (+l.payment || 0) - paid), key: `prestamo:${l.id}:${d}` });
      }
    }

    for (const r of state.recurring || []) {
      if (r.paused || !r.anchor) continue;
      const from = r.lastDone ? addDays(r.lastDone, 1) : r.anchor;
      const dates = occurrences(r, from, addDays(today, lookahead(freqOf(r), soon)), 90);
      if (!dates.length) continue;
      out.push({
        kind: r.kind === 'ingreso' ? 'ingreso_fijo' : 'gasto_fijo', id: r.id, name: r.name, date: dates[0],
        days: diffDays(today, dates[0]), count: dates.length, amount: +r.amount || 0, variable: !!r.variable, key: `fijo:${r.id}:${dates[0]}`,
      });
    }
    return out.sort((a, b) => a.date.localeCompare(b.date));
  }

  /** Avisos del día para el servidor: qué mandar como notificación hoy. */
  function notifications(state, today, money) {
    const fmt = n => (money ? money(n) : String(Math.round(n)));
    const whenText = days => (days === 0 ? 'hoy' : days === 1 ? 'mañana' : days < 0 ? `hace ${-days} ${days === -1 ? 'día' : 'días'}` : `en ${days} días`);
    const out = [];
    for (const p of pending(state, today, { soonDays: 2 })) {
      const since = diffDays(p.date, today);
      if (p.kind === 'corte' && since <= 2) {
        out.push({ key: `${p.key}:${today}`, tag: `corte-${p.id}`, url: '/#corte', title: `Cortó tu tarjeta ${p.name}`, body: '¿Cuánto hay que pagar este mes? Toca para registrar el pago mínimo y el pago para no generar intereses.' });
      } else if (p.kind === 'tarjeta' && [2, 0, -1].includes(p.days)) {
        out.push({ key: `${p.key}:${today}`, tag: `tarjeta-${p.id}`, url: '/#deudas', title: p.days < 0 ? `Venció el pago de ${p.name}` : `Paga tu tarjeta ${p.name} ${whenText(p.days)}`, body: `Mínimo ${fmt(p.restMin)} · para no generar intereses ${fmt(p.restAll)}.` });
      } else if (p.kind === 'prestamo' && (p.days === 0 || p.days === 1)) {
        out.push({ key: `${p.key}:${today}`, tag: `prestamo-${p.id}`, url: '/#deudas', title: `Pago de ${p.name} ${whenText(p.days)}`, body: `Monto: ${fmt(p.amount)}.` });
      } else if (p.kind === 'gasto_fijo' && p.date === today) {
        out.push({ key: `${p.key}:${today}`, tag: `fijo-${p.id}`, url: '/#fijos', title: `Hoy toca pagar ${p.name}`, body: `${p.variable ? 'Aprox. ' : ''}${fmt(p.amount)}. Toca para registrarlo.` });
      } else if (p.kind === 'ingreso_fijo' && p.date === today) {
        out.push({ key: `${p.key}:${today}`, tag: `fijo-${p.id}`, url: '/#fijos', title: `¿Ya recibiste ${p.name}?`, body: `${p.variable ? 'Aprox. ' : ''}${fmt(p.amount)}. Toca para registrarlo.` });
      }
    }
    return out;
  }

  g.FZSchedule = {
    FREQ, freqOf, iso, parse, addDays, diffDays, withDay,
    occurrences, next, prev, upcoming,
    lastCut, nextCut, dueAfterCut, statementFor, paidTo,
    loanSchedule, pending, notifications,
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
