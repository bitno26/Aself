// ===== Constants (all amounts are minutes) =====
const TOTAL_MIN = 21 * 60;       // monthly total
const DIAL_FULL_AT = 7 * 60;     // "available hours" dial: its number counts down from 7h, its ring completes at 7h used
const PURPLE_AT = 14 * 60;       // remaining-hours dial: purple below 14h; from 14h down its label switches to the "with deduction" wording
const DAY_START = 7 * 60 + 30;   // a late entry always starts at 07:30 ...
const DAY_END = 14 * 60 + 30;    // ... and must end by 14:30
const KEY = 'delay-log-v1';
const MAX_FP = 5;                // forgotten-fingerprint requests allowed
const FP_LIMIT_MESSAGE = `لا يمكن تقديم أكثر من ${MAX_FP} طلبات في الشهر`;
const MAX_ABS = 31;              // longest absence (working days) accepted in one record
const KINDS = ['حضور', 'انصراف'];   // movement types
const DAYS_OFF = [5, 6];         // Friday, Saturday
const SWIPE_RATIO = 0.45;        // share of a row's width to swipe before it is deleted
const MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
const icon = body => `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round">${body}</svg>`;
const CAL_ICON = icon('<rect x="3.5" y="5" width="17" height="15.5" rx="3"/><path d="M3.5 10h17M8 3v4M16 3v4"/>');
const CLOCK_ICON = icon('<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>');
const CHEVRON_ICON = icon('<path d="M6 9l6 6 6-6"/>');

// ===== State =====
let entries = [];                // [{type: 'delay' | 'early', date: 'yyyy/mm/dd', minutes, start: 'HH:MM', end: 'HH:MM'} | {type: 'fp', date, kind, minutes: 0} | {type: 'abs', date, end, days, minutes: 0}]
let resetTimer = null;
let errorTimer = null;
let calTarget = null, viewY = 0, viewM = 0;   // date popup
let drag = null, removing = false;            // row swipe

// ===== Helpers =====
const $ = id => document.getElementById(id);
const pad = n => String(n).padStart(2, '0');
const hhmm = min => `${pad(Math.floor(min / 60))}:${pad(min % 60)}`;
const fmtDate = d => `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())}`;
const okDate = d => /^\d{4}\/\d{2}\/\d{2}$/.test(d);
const okTime = t => /^([01]\d|2[0-3]):[0-5]\d$/.test(t);
// Hindi / Persian digits -> 0-9
const toLatin = s => String(s)
    .replace(/[\u0660-\u0669]/g, c => c.charCodeAt(0) - 0x0660)
    .replace(/[\u06F0-\u06F9]/g, c => c.charCodeAt(0) - 0x06F0);
const sumMinutes = () => entries.reduce((s, e) => s + e.minutes, 0);
const isDayOff = d => {
    const [y, m, day] = d.split('/').map(Number);
    return DAYS_OFF.includes(new Date(y, m - 1, day).getDay());
};
const hasAbsence = date => entries.some(e => e.type === 'abs' && e.date <= date && e.end >= date);
// Last day of an absence of n working days that starts on `start` (days off are skipped)
const absenceEnd = (start, n) => {
    const [y, m, day] = start.split('/').map(Number);
    const d = new Date(y, m - 1, day);
    for (let counted = 1; counted < n;) {
        d.setDate(d.getDate() + 1);
        if (!DAYS_OFF.includes(d.getDay())) counted++;
    }
    return fmtDate(d);
};

// Stored times and the native picker use 24-hour "HH:MM".
const toMin = t => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
const fmt12 = min => `${Math.floor(min / 60) % 12 || 12}:${pad(min % 60)}`;
const clearField = id => {
    const el = $(id);
    el.value = '';
    el.parentElement.classList.remove('filled');
};

// ===== Rendering =====
const CALC_MODES = {
    late: {
        type: 'delay',
        note: 'سيتم احتساب وقت الحضور تلقائياً من الساعة 7:30 ص',
        duplicate: 'لا يمكن إضافة دخول متأخر مرتين في يوم واحد'
    },
    early: {
        type: 'early',
        note: 'سيتم احتساب وقت الخروج تلقائياً إلى الساعة 2:30 م',
        duplicate: 'لا يمكن إضافة خروج مبكر مرتين في يوم واحد'
    }
};

const timeEditor = $('calc-time-editor');
const timeHour = $('calc-hour');
const timeMinute = $('calc-minute');
const timePicker = $('calc-picker');
const touchClock = window.matchMedia('(pointer: coarse)');

function readTimeFromEditor() {
    if (!/^\d{1,2}$/.test(timeHour.value) || !/^\d{0,2}$/.test(timeMinute.value)) return null;
    const hour = Number(timeHour.value);
    const minute = Number(timeMinute.value);
    if (hour > 23 || minute > 59) return null;

    // Hours 1–6 are afternoon when typed in the workday's 12-hour format.
    const hour24 = hour >= 1 && hour <= 6 ? hour + 12 : hour;
    return hour24 * 60 + minute;
}

function readPickerTime() {
    return okTime(timePicker.value) ? toMin(timePicker.value) : null;
}

function syncCalcTime(time) {
    const pickerValue = time === null ? '' : hhmm(time);
    if (timePicker.value !== pickerValue) timePicker.value = pickerValue;
    $('calc-time-display').textContent = time === null ? '0  :  00' : fmt12(time).replace(':', '  :  ');
    updateTimeCalc();
}

function updateTimeFromEditor() {
    syncCalcTime(readTimeFromEditor());
}

function readTimeCalc() {
    const mode = CALC_MODES[$('calc-mode').value];
    if (!mode) return { error: 'يرجى اختيار نوع السجل' };

    const time = timePicker.type === 'time' && touchClock.matches ? readPickerTime() : readTimeFromEditor();
    if (time === null) return { mode, error: 'يرجى إدخال وقت صحيح' };
    if (mode.type === 'early' && time < DAY_START) {
        return { mode, error: 'الوقت المسموح يبدأ من الساعة 7:30 صباحاً' };
    }
    if (time < DAY_START || time > DAY_END) {
        return { mode, error: 'الوقت المسموح من 7:30 صباحاً حتى 2:30 مساءً' };
    }

    const start = mode.type === 'delay' ? DAY_START : time;
    const end = mode.type === 'early' ? DAY_END : time;
    if (start === end) {
        const error = mode.type === 'delay'
            ? 'وقت الدخول يجب أن يكون بعد 7:30 صباحاً'
            : 'وقت الخروج يجب أن يكون قبل 2:30 مساءً';
        return { mode, error };
    }
    return { mode, start, end };
}

function clearTimeCalc(keepMode = false) {
    if (!keepMode) $('calc-mode').value = '';
    ['calc-date', 'f-kind', 'a-days'].forEach(clearField);
    timeHour.value = '';
    timeMinute.value = '';
    updateCalcMode();
    syncCalcTime(null);
}

function updateCalcMode() {
    const mode = $('calc-mode').value;
    const fingerprint = mode === 'fp';
    const absence = mode === 'abs';
    $('calc-fp-field').hidden = !fingerprint;
    $('calc-abs-field').hidden = !absence;
    $('calc-time-field').hidden = fingerprint || absence;
    $('calc-result').hidden = fingerprint || absence;
    $('calc-note').textContent = fingerprint ? FP_LIMIT_MESSAGE : CALC_MODES[mode]?.note || '';
}

function updateTimeCalc() {
    const { error, start, end } = readTimeCalc();
    $('calc-out').value = error ? '00:00' : hhmm(end - start);
}

function render() {
    const used = sumMinutes();
    const left = Math.max(0, TOTAL_MIN - used);
    const avail = Math.max(0, DIAL_FULL_AT - used);

    const card = $('timer-card'), dcard = $('delay-card');
    $('main-hours').innerText = hhmm(left);
    $('total-label').innerText = left <= PURPLE_AT ? 'ساعات متاحة بحسم' : 'إجمالي الساعات';
    card.dataset.state = left < PURPLE_AT ? 'purple' : 'green';
    card.style.setProperty('--pct', (left / TOTAL_MIN) * 100);
    $('stat-delay').innerText = hhmm(avail);
    dcard.dataset.state = avail > 0 ? 'green' : 'red';   // red = no available time left
    dcard.style.setProperty('--pct', Math.min(100, (used / DIAL_FULL_AT) * 100));

    // Entries can be added in any order. Both tables draw on one shared pool, so everything is ordered by
    // date and time: colors follow that chronological order (green while available hours remained before
    // the entry - the entry that exhausts them is green too - purple afterwards) and each table lists newest first.
    const key = e => `${e.date} ${e.start || '00:00'} ${e.end || '00:00'}`;
    const sorted = entries.map((e, i) => ({ e, i })).sort((a, b) => (key(a.e) < key(b.e) ? -1 : key(a.e) > key(b.e) ? 1 : 0));
    let before = 0;   // total consumed before each entry
    const rows = { delay: [], early: [], fp: [], abs: [] };
    sorted.forEach(({ e, i }) => {
        if (e.type === 'fp') {   // forgotten fingerprint: logged only, never counted
            rows.fp.push(`<div class="row" data-i="${i}"><div class="row-bg">حذف</div><div class="row-in two"><span>${e.date}</span><span>${e.kind}</span></div></div>`);
            return;
        }
        if (e.type === 'abs') {   // absence: logged only, never counted
            const when = e.days > 1
                ? `<span class="rng"><span dir="ltr">${e.date}</span> إلى <span dir="ltr">${e.end}</span></span>`
                : `<span>${e.date}</span>`;
            rows.abs.push(`<div class="row" data-i="${i}"><div class="row-bg">حذف</div><div class="row-in abs">${when}<span>${e.days}</span></div></div>`);
            return;
        }
        const lvl = before < DIAL_FULL_AT ? 'green' : 'purple';
        before += e.minutes;
        const range = e.start && e.end
            ? `<span class="rng"><span dir="ltr">${fmt12(toMin(e.start))}</span> - <span dir="ltr">${fmt12(toMin(e.end))}</span></span>`
            : '<span>-</span>';
        const duration = hhmm(e.minutes).replace(/^0/, '');
        rows[e.type].push(`<div class="row lvl-${lvl}" data-i="${i}"><div class="row-bg">حذف</div><div class="row-in"><span>${e.date}</span>${range}<span>${duration}</span></div></div>`);
    });
    ['delay', 'early', 'fp', 'abs'].forEach(t => {
        $(`${t}-body`).innerHTML = rows[t].reverse().join('');   // newest first
        $(`${t}-empty`).hidden = rows[t].length > 0;
        $(`${t}-hint`).hidden = rows[t].length === 0;
    });
}

function showError(msg) {
    const errDiv = $('error-log');
    errDiv.innerText = msg;
    clearTimeout(errorTimer);
    errorTimer = setTimeout(() => errDiv.innerText = "", 3000);
}

// ===== Persistence (localStorage: stays on this device / browser) =====
const snapshotState = () => ({ log: entries, month: Number($('month-sel').value) });

// Older saves used dd/mm/yyyy; dates are now yyyy/mm/dd
const normDate = d => {
    const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(d);
    return m ? `${m[3]}/${m[2]}/${m[1]}` : d;
};

function applyState(s) {
    const log = Array.isArray(s && s.log) ? s.log : [];
    const valid = e => {
        if (!e || !okDate(e.date)) return false;
        if (e.type === 'fp') return KINDS.includes(e.kind);
        if (e.type === 'abs') return okDate(e.end) && e.end >= e.date && Number.isInteger(e.days) && e.days > 0;
        return Number.isInteger(e.minutes) && e.minutes > 0;
    };
    entries = log
        .map(e => e && Object.assign({}, e, { date: normDate(e.date) }))
        .filter(valid)
        .map(e => {
            if (e.type === 'fp') return { type: 'fp', date: e.date, kind: e.kind, minutes: 0 };
            if (e.type === 'abs') return { type: 'abs', date: e.date, end: e.end, days: e.days, minutes: 0 };
            return {
                type: e.type === 'early' ? 'early' : 'delay',
                date: e.date,
                minutes: e.minutes,
                start: okTime(e.start) ? e.start : '',
                end: okTime(e.end) ? e.end : ''
            };
        });
    const mo = s && s.month;
    $('month-sel').value = Number.isInteger(mo) && mo >= 0 && mo <= 11 ? mo : new Date().getMonth();
}

function saveLocal() {
    try { localStorage.setItem(KEY, JSON.stringify(snapshotState())); return true; }
    catch (e) { return false; }
}

function save() {
    if (!saveLocal()) showError("تعذّر حفظ البيانات في هذا المتصفح");
}

// ===== Actions =====
function addEntry(entry) {
    const before = sumMinutes();
    if (entry.minutes > 0 && before + entry.minutes > TOTAL_MIN) {
        showError("خطأ: الساعات المتبقية لا تكفي");
        return false;
    }
    entries.push(entry);
    if (!saveLocal()) {
        entries.pop();
        showError("تعذّر حفظ البيانات في هذا المتصفح");
        return false;
    }
    render();
    // The entry that uses up the available hours (7h) triggers a notice that stays until the OK button is pressed
    if (before < DIAL_FULL_AT && before + entry.minutes >= DIAL_FULL_AT) $('notice-overlay').hidden = false;
    return true;
}

function addFromCalculator(event) {
    event.preventDefault();
    const mode = $('calc-mode').value;
    if (!mode) return showError('يرجى اختيار نوع السجل');

    const date = $('calc-date').value || fmtDate(new Date());
    const [year, month, day] = date.split('/').map(Number);
    if (!okDate(date) || fmtDate(new Date(year, month - 1, day)) !== date) {
        return showError("يرجى اختيار تاريخ صحيح");
    }

    let added;
    switch (mode) {
        case 'fp': added = addFp(date); break;
        case 'abs': added = addAbs(date); break;
        default: added = addTimeEntry(date);
    }
    if (added) {
        $('error-log').innerText = '';
        clearTimeCalc(true);
    }
}

function addTimeEntry(date) {
    const { mode, error, start, end } = readTimeCalc();
    if (error) return showError(error);

    if (isDayOff(date)) return showError("التاريخ يوافق يوم إجازة");
    if (hasAbsence(date)) return showError("لا يمكن إضافة سجل لوجود سجل غياب في نفس اليوم");
    if (entries.some(e => e.type === mode.type && e.date === date)) return showError(mode.duplicate);

    return addEntry({ type: mode.type, date, minutes: end - start, start: hhmm(start), end: hhmm(end) });
}

// Forgotten fingerprint: only logged in its own table, never touches the time dials
function addFp(date) {
    const kind = $('f-kind').value;

    if (!KINDS.includes(kind)) return showError("يرجى اختيار نوع الحركة");
    if (entries.filter(e => e.type === 'fp').length >= MAX_FP) return showError(FP_LIMIT_MESSAGE);
    if (isDayOff(date)) return showError("التاريخ يوافق يوم إجازة");
    if (hasAbsence(date)) return showError("لا يمكن إضافة سجل لوجود سجل غياب في نفس اليوم");
    if (kind === 'حضور' && entries.some(e => e.type === 'delay' && e.date === date)) return showError("لا يمكن تسجيل نسيان بصمة حضور لوجود سجل حضور متأخر");
    if (kind === 'انصراف' && entries.some(e => e.type === 'early' && e.date === date)) return showError("لا يمكن تسجيل نسيان بصمة انصراف لوجود سجل خروج مبكر");
    if (entries.some(e => e.type === 'fp' && e.date === date && e.kind === kind)) return showError("لا يمكن إضافة نفس نوع الحركة مرتين في يوم واحد");
    return addEntry({ type: 'fp', date, kind, minutes: 0 });
}

// Absence: n working days from the chosen date; logged only, never touches the time dials
function addAbs(date) {
    const days = Number(toLatin($('a-days').value));

    if (!Number.isInteger(days) || days < 1 || days > MAX_ABS) return showError("عدد الأيام غير صحيح");
    if (isDayOff(date)) return showError("التاريخ يوافق يوم إجازة");
    const end = absenceEnd(date, days);
    const clash = entries.some(e => (e.type === 'abs' ? e.date <= end && e.end >= date : e.date >= date && e.date <= end));
    if (clash) return showError("لا يمكن تسجيل غياب لوجود سجل سابق في نفس اليوم");
    return addEntry({ type: 'abs', date, end, days, minutes: 0 });
}

// Two-tap confirmation (window.confirm is unreliable in embedded views)
function disarmReset() {
    const btn = $('btn-reset');
    clearTimeout(resetTimer);
    resetTimer = null;
    btn.innerText = btn.dataset.label;
    btn.classList.remove('armed');
}

function resetAll() {
    const btn = $('btn-reset');
    if (resetTimer === null) {
        btn.dataset.label = btn.innerText;
        btn.innerText = 'اضغط مرة أخرى لتأكيد الحذف';
        btn.classList.add('armed');
        resetTimer = setTimeout(disarmReset, 3000);
        return;
    }
    disarmReset();
    entries = [];
    clearTimeCalc();
    $('month-sel').value = new Date().getMonth();
    render();
    save();
}

// ===== Row swipe: right to left deletes =====
function onSwipeStart(e) {
    const row = e.target.closest('.row');
    if (!row || drag || removing || e.button !== 0) return;
    const inner = row.querySelector('.row-in');
    inner.style.transition = 'none';
    drag = { row, inner, x0: e.clientX, y0: e.clientY, id: e.pointerId, dx: 0, started: false };
    try { row.setPointerCapture(e.pointerId); } catch (err) {}
}

function onSwipeMove(e) {
    if (!drag || e.pointerId !== drag.id) return;
    const dx = e.clientX - drag.x0;
    if (!drag.started) {
        const dy = Math.abs(e.clientY - drag.y0);
        if (Math.max(Math.abs(dx), dy) < 10) return;
        if (dx >= 0 || -dx <= dy) {
            drag.inner.style.transition = '';
            drag = null;
            return;
        }
        drag.started = true;
    }
    drag.dx = Math.min(0, dx);
    drag.inner.style.transform = `translateX(${drag.dx}px)`;
    drag.row.classList.toggle('ready', -drag.dx >= drag.row.offsetWidth * SWIPE_RATIO);
}

function onSwipeEnd(e) {
    if (!drag || e.pointerId !== drag.id) return;
    const { row, inner, dx } = drag;
    drag = null;
    inner.style.transition = '';
    if (e.type === 'pointerup' && -dx >= row.offsetWidth * SWIPE_RATIO) {
        removing = true;
        inner.style.transform = 'translateX(-105%)';
        setTimeout(() => {
            entries.splice(+row.dataset.i, 1);
            removing = false;
            render();
            clearTimeCalc();
            save();
        }, 180);
    } else {
        inner.style.transform = '';
        row.classList.remove('ready');
    }
}

// ===== Calendar popup =====
function renderCal() {
    $('cal-title').innerText = `${MONTHS[viewM]} ${viewY}`;
    const offset = new Date(viewY, viewM, 1).getDay();       // Sunday-first
    const count = new Date(viewY, viewM + 1, 0).getDate();
    const today = fmtDate(new Date());
    let html = '<i></i>'.repeat(offset);
    for (let d = 1; d <= count; d++) {
        const v = `${viewY}/${pad(viewM + 1)}/${pad(d)}`;
        html += `<button type="button" class="day${v === calTarget.value ? ' sel' : ''}${v === today ? ' today' : ''}" data-v="${v}">${d}</button>`;
    }
    $('cal-days').innerHTML = html;
}

function openCal(input) {
    calTarget = input;
    const m = /^(\d{4})\/(\d{2})\/(\d{2})$/.exec(input.value);
    const base = m ? new Date(+m[1], +m[2] - 1, +m[3]) : new Date();
    viewY = base.getFullYear();
    viewM = base.getMonth();
    renderCal();
    $('cal-overlay').hidden = false;
}

function closeCal() { $('cal-overlay').hidden = true; }

function pickDate(v) {
    calTarget.value = v;
    calTarget.parentElement.classList.toggle('filled', !!v);
    closeCal();
}

function shiftMonth(step) {
    viewM += step;
    if (viewM < 0) { viewM = 11; viewY--; }
    if (viewM > 11) { viewM = 0; viewY++; }
    renderCal();
}

// ===== Init =====
document.querySelectorAll('.date-field:not(.typed)').forEach(f =>
    f.insertAdjacentHTML('beforeend', f.classList.contains('time-field') ? CLOCK_ICON : f.querySelector('select') ? CHEVRON_ICON : CAL_ICON));

document.querySelectorAll('.date-input').forEach(el => {
    const open = () => openCal(el);
    el.addEventListener('click', open);
    el.addEventListener('keydown', e => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); }
    });
});

$('calc-form').addEventListener('submit', addFromCalculator);
$('btn-calc-reset').addEventListener('click', () => clearTimeCalc());
$('calc-mode').addEventListener('change', () => {
    updateCalcMode();
    updateTimeCalc();
});

timePicker.parentElement.classList.toggle('native-time', timePicker.type === 'time');
timePicker.min = hhmm(DAY_START);
timePicker.max = hhmm(DAY_END);

const timeDigits = value => toLatin(value).replace(/\D/g, '').slice(0, 2);
const focusMinutes = () => {
    timeMinute.focus();
    timeMinute.select();
};
function setEditorTimeFromText(value, allowCompact = false) {
    const text = toLatin(value).trim();
    const match = /^(\d{1,2})\s*[:：]\s*(\d{1,2})$/.exec(text)
        || (allowCompact && /^(\d{1,2})(\d{2})$/.exec(text));
    if (!match) return false;

    timeHour.value = String(Number(match[1]));
    timeMinute.value = pad(Number(match[2]));
    updateTimeFromEditor();
    return true;
}
timeHour.addEventListener('input', () => {
    if (setEditorTimeFromText(timeHour.value)) return;
    const hasSeparator = /[:：]/.test(timeHour.value);
    const digits = timeDigits(timeHour.value);
    timeHour.value = digits ? String(Number(digits)) : '';
    updateTimeFromEditor();
    if (hasSeparator || digits.length === 2 || Number(digits) > 2) focusMinutes();
});
timeMinute.addEventListener('input', () => {
    if (setEditorTimeFromText(timeMinute.value)) return;
    timeMinute.value = timeDigits(timeMinute.value);
    updateTimeFromEditor();
});
timeMinute.addEventListener('blur', () => {
    if (timeMinute.value.length === 1) timeMinute.value = pad(Number(timeMinute.value));
});
timeEditor.addEventListener('click', event => {
    if (event.target === timeHour || event.target === timeMinute) return;
    timeHour.focus();
    timeHour.select();
});
timeEditor.addEventListener('keydown', event => {
    if (event.key === ':' || event.key === '：') {
        event.preventDefault();
        if (event.target === timeHour) focusMinutes();
    }
    if (event.target === timeMinute && event.key === 'Backspace' && !timeMinute.value) {
        event.preventDefault();
        timeHour.focus();
        timeHour.select();
    }
});
timeEditor.addEventListener('paste', event => {
    if (setEditorTimeFromText(event.clipboardData.getData('text'), true)) event.preventDefault();
});
const readPicker = () => {
    const time = readPickerTime();
    if (time === null) {
        timeHour.value = '';
        timeMinute.value = '';
    } else {
        [timeHour.value, timeMinute.value] = fmt12(time).split(':');
    }
    syncCalcTime(time);
};
timePicker.addEventListener('input', readPicker);
timePicker.addEventListener('change', readPicker);

$('month-sel').innerHTML = MONTHS.map((m, i) => `<option value="${i}">${String(i + 1).padStart(2, '0')} ${m}</option>`).join('');
$('month-sel').value = new Date().getMonth();
$('month-sel').addEventListener('change', save);

$('f-kind').addEventListener('change', e => e.target.parentElement.classList.toggle('filled', !!e.target.value));
$('a-days').addEventListener('input', e => {   // days are typed: digits only, caption moves up once there is a value
    e.target.value = toLatin(e.target.value).replace(/\D/g, '');
    e.target.parentElement.classList.toggle('filled', !!e.target.value);
});
$('btn-reset').addEventListener('click', resetAll);
$('notice-ok').addEventListener('click', () => { $('notice-overlay').hidden = true; });
$('cal-prev').addEventListener('click', () => shiftMonth(-1));
$('cal-next').addEventListener('click', () => shiftMonth(1));
$('cal-today').addEventListener('click', () => pickDate(fmtDate(new Date())));
$('cal-clear').addEventListener('click', () => pickDate(''));
$('cal-days').addEventListener('click', e => {
    const b = e.target.closest('.day');
    if (b) pickDate(b.dataset.v);
});
$('cal-overlay').addEventListener('click', e => { if (e.target === e.currentTarget) closeCal(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeCal(); });

const app = document.querySelector('.app');   // swipe covers both tables
app.addEventListener('pointerdown', onSwipeStart);
app.addEventListener('pointermove', onSwipeMove);
app.addEventListener('pointerup', onSwipeEnd);
app.addEventListener('pointercancel', onSwipeEnd);

try {
    const saved = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (saved) applyState(saved);
} catch (e) {}
clearTimeCalc();
render();

// ===== PWA: keep saved entries from being cleaned up automatically, and work offline =====
if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    window.addEventListener('load', () => navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' })
        .then(reg => reg.update())
        .catch(() => {}));
}

function hasUnfinishedWork() {
    const fields = ['calc-hour', 'calc-minute', 'calc-picker', 'calc-date', 'f-kind', 'a-days'];
    return fields.some(id => $(id).value)
        || resetTimer !== null || drag !== null || removing
        || !$('cal-overlay').hidden || !$('notice-overlay').hidden;
}

function enableAppUpdates() {
    const versionPattern = /^\d+\.\d+\.\d+-r\d+$/;
    const revision = document.querySelector('meta[name="app-revision"]')?.content
        || new URL(document.currentScript.src).searchParams.get('v');
    if (!versionPattern.test(revision)) return;
    const checkUrl = new URL('index.html', location.href);
    checkUrl.searchParams.set('check-app-update', '1');
    const button = $('btn-update');
    const status = $('update-status');
    const versions = new Intl.Collator('en', { numeric: true });
    const report = message => { if (status) status.textContent = message; };
    let checking = false;
    let lastCheck = 0;

    async function checkForUpdate(manual = false) {
        if (checking || (!manual && Date.now() - lastCheck < 15000)) return;
        if (!navigator.onLine) {
            if (manual) report('اتصل بالإنترنت للتحقق من التحديث.');
            return;
        }

        lastCheck = Date.now();
        checking = true;
        if (button) button.disabled = true;
        if (manual) report('جارٍ التحقق من التحديث…');
        const connection = new AbortController();
        const timeout = setTimeout(() => connection.abort(), 8000);
        try {
            const response = await fetch(checkUrl, { cache: 'no-store', signal: connection.signal });
            if (!response.ok) throw new Error('Update check failed');
            const latestPage = new DOMParser().parseFromString(await response.text(), 'text/html');
            const latest = latestPage.querySelector('meta[name="app-revision"]')?.content;
            if (!versionPattern.test(latest)) throw new Error('Invalid app revision');
            if (versions.compare(latest, revision) <= 0) {
                report(manual ? 'أنت تستخدم أحدث نسخة.' : '');
                return;
            }

            if (hasUnfinishedWork()) {
                report('يتوفر تحديث. أكمل الإدخال الحالي ثم اضغط «تحديث التطبيق».');
                return;
            }
            if (document.visibilityState !== 'visible') return;

            const nextPage = new URL(location.href);
            if (nextPage.searchParams.get('app-update') === latest && !manual) {
                report('يتوفر تحديث. اضغط «تحديث التطبيق» لإعادة المحاولة.');
                return;
            }
            nextPage.searchParams.set('app-update', latest);
            location.replace(nextPage.href);
        } catch {
            if (manual) report('تعذّر التحقق من التحديث. حاول مرة أخرى.');
        } finally {
            clearTimeout(timeout);
            checking = false;
            if (button) button.disabled = false;
        }
    }

    const checkVisiblePage = () => {
        if (document.visibilityState === 'visible') checkForUpdate();
    };
    if (button) {
        button.hidden = false;
        button.addEventListener('click', () => checkForUpdate(true));
    }
    window.addEventListener('pageshow', checkVisiblePage);
    window.addEventListener('online', () => {
        lastCheck = 0;
        checkVisiblePage();
    });
    window.addEventListener('focus', checkVisiblePage);
    document.addEventListener('visibilitychange', checkVisiblePage);
}

if (location.protocol.startsWith('http')) enableAppUpdates();
