const STORAGE = {
	accounts: 'bal-sabha.accounts.v1',
	members: 'bal-sabha.members.v1',
	attendance: 'bal-sabha.attendance.v1',
	reports: 'bal-sabha.reports.v1',
	rosterSeed: 'bal-sabha.roster-seed.v1',
	session: 'bal-sabha.session.v1',
	sheetSyncUrl: 'bal-sabha.sheet-sync-url.v1',
	sheetSyncSecret: 'bal-sabha.sheet-sync-secret.v1'
};
const GROUPS = ['Bal 0', 'Bal 1', 'Bal 2A', 'Bal 2B', 'Bal 3'];
const DEFAULT_SHEET_SYNC_URL = 'https://script.google.com/macros/s/AKfycbzqBvPrmy_R8XOkOuBba5jrFgoQJL7vnpBnfkDFUm0QZbTuFXFpMD0Qxfk8F6T53E5N/exec';
function sheetSyncUrl() { return localStorage.getItem(STORAGE.sheetSyncUrl)?.trim() || DEFAULT_SHEET_SYNC_URL; }
const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
let state = { members: [], attendance: {}, reports: {}, selectedGroup: 'All', attendanceGroup: GROUPS[0], authMode: 'login', statuses: {}, pendingRemoveId: '', pendingEditId: '' };
let toastTimer;

function read(key, fallback) {
	try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
}

function write(key, value) { localStorage.setItem(key, JSON.stringify(value)); }
function escapeHtml(value = '') { return String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]); }
function capitalizeName(value = '') { return String(value).trim().toLocaleLowerCase().replace(/(^|[\s'-])(\p{L})/gu, (_, separator, letter) => separator + letter.toLocaleUpperCase()); }
function newId() { return globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`; }
function canonicalGroup(value) {
	const text = String(value ?? '').trim().toLowerCase().replace(/bal\s*sabha|bal|sabha/g, '').replace(/\s+/g, '');
	if (text === '0') return 'Bal 0';
	if (text === '1') return 'Bal 1';
	if (text === '2a' || text === '2-a') return 'Bal 2A';
	if (text === '2b' || text === '2-b') return 'Bal 2B';
	if (text === '3') return 'Bal 3';
	return '';
}
function gradeValue(value) { return String(value ?? '').trim().toUpperCase().replace(/^GRADE\s*/, '').replace(/\s+/g, '').replace(/\.0$/, '').replace(/TH$/, 'TH'); }
function advanceGrade(member) {
	if (member.gradeAdvancedFor2027) return member;
	const grade = gradeValue(member.grade);
	const nextGrade = {
		'PREK': 'KG', 'PRE-K': 'KG', 'PRE-KINDERGARTEN': 'KG',
		'KG': '1', 'K': '1', 'KINDERGARTEN': '1',
		'1': '2', '1ST': '2', '1STGRADE': '2',
		'2': '3', '2ND': '3', '2NDGRADE': '3',
		'3': '4', '3RD': '4', '3RDGRADE': '4',
		'4': '5', '4TH': '5', '4THGRADE': '5',
		'5': '6', '5TH': '6', '5THGRADE': '6',
		'6': '7', '6TH': '7', '6THGRADE': '7',
		'7': '8', '7TH': '8', '7THGRADE': '8',
		'8': '9', '8TH': '9', '8GRADE': '9'
	}[grade];
	return nextGrade ? { ...member, grade: nextGrade, gradeAdvancedFor2027: true } : { ...member, gradeAdvancedFor2027: true };
}
function classifyMember(member) {
	const source = canonicalGroup(member.sourceGroup || member.group);
	if (member.sabhaOverride && GROUPS.includes(member.group)) return { ...member, group: member.group };
	const grade = gradeValue(member.grade);
	if (['9', '9TH', '9GRADE'].includes(grade)) return null;
	if (['PREK', 'PRE-K', 'PREKINDERGARTEN', 'KG', 'K', 'KINDERGARTEN'].includes(grade)) return { ...member, group: 'Bal 0' };
	if (['1', '1ST', '1STGRADE', '2', '2ND', '2NDGRADE'].includes(grade)) return { ...member, group: 'Bal 1' };
	if (['3', '3RD', '3RDGRADE', '4', '4TH', '4THGRADE'].includes(grade)) return { ...member, group: 'Bal 2A' };
	if (['5', '5TH', '5THGRADE', '6', '6TH', '6THGRADE'].includes(grade)) return { ...member, group: 'Bal 2B' };
	if (['7', '7TH', '7THGRADE', '8', '8TH', '8GRADE'].includes(grade)) return { ...member, group: 'Bal 3' };
	if (!GROUPS.includes(source)) return null;
	return { ...member, group: source };
}
function percentValue(value) {
	if (value === undefined || value === null || String(value).trim() === '') return null;
	const number = Number(String(value).replace('%', '').trim());
	return Number.isFinite(number) ? number : null;
}
function formatPercent(value) { return value === null || value === undefined ? '—' : `${new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 }).format(Number(value))}%`; }
function mostRecentSunday(date = new Date()) {
	const result = new Date(date.getFullYear(), date.getMonth(), date.getDate());
	result.setDate(result.getDate() - result.getDay());
	return dateInputValue(result);
}
function dateInputValue(date) {
	return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}
function lastSunday(year, monthIndex) {
	const date = new Date(year, monthIndex + 1, 0);
	date.setDate(date.getDate() - date.getDay());
	return dateInputValue(date);
}
function groupMembers(group = null) { return state.members.filter(member => !group || member.group === group); }
function sessions() { return Object.keys(state.attendance).sort(); }
function memberAnnualRate(member, year) {
	const yearSessions = sessions().filter(date => date.startsWith(`${year}-`));
	const eligibleSessions = yearSessions.filter(date => ['present', 'absent'].includes(state.attendance[date]?.[member.id]));
	if (!eligibleSessions.length) return null;
	const present = eligibleSessions.filter(date => state.attendance[date]?.[member.id] === 'present').length;
	return present / eligibleSessions.length * 100;
}
function average(values) { return values.length ? values.reduce((total, value) => total + value, 0) / values.length : null; }

function parseCsvRows(text) {
	const rows = [];
	let row = [], cell = '', quoted = false;
	const source = text.replace(/^\uFEFF/, '');
	for (let index = 0; index < source.length; index += 1) {
		const char = source[index];
		if (char === '"' && quoted && source[index + 1] === '"') { cell += '"'; index += 1; }
		else if (char === '"') quoted = !quoted;
		else if (char === ',' && !quoted) { row.push(cell.trim()); cell = ''; }
		else if ((char === '\n' || char === '\r') && !quoted) {
			if (char === '\r' && source[index + 1] === '\n') index += 1;
			row.push(cell.trim());
			if (row.some(value => value !== '')) rows.push(row);
			row = []; cell = '';
		} else cell += char;
	}
	row.push(cell.trim());
	if (row.some(value => value !== '')) rows.push(row);
	return rows;
}

function parseCsv(text) {
	const rows = parseCsvRows(text);
	if (rows.length < 2) throw new Error('The CSV needs a header row and at least one balak.');
	const headers = rows[0].map(value => value.toLowerCase().replace(/[^a-z0-9%]/g, ''));
	const findColumn = candidates => headers.findIndex(header => candidates.includes(header));
	const nameColumn = findColumn(['fullname', 'balakname', 'name', 'balak']);
	const idColumn = findColumn(['bkmsid', 'bkmsidnumber', 'bkms']);
	const groupColumn = findColumn(['balsabha', 'sabha', 'group', 'currentbalsabha']);
	const gradeColumn = findColumn(['grade', 'class', 'schoolgrade']);
	const percentageColumn = findColumn(['2026%', '2026percent', '2026percentage', '2026percentages', 'attendance2026', 'attendance2026%', 'percentage2026', '2026attendance', 'percentage', 'percent', 'attendancepercentage']);
	const allTimeColumn = findColumn(['alltimepercentage', 'alltimepercent', 'alltimeattendancepercentage']);
	if (nameColumn < 0 || groupColumn < 0 || gradeColumn < 0) {
		throw new Error('CSV headers must include full name, Bal Sabha, and grade. A 2026 percentage column is optional.');
	}
	return rows.slice(1).map(row => ({
		id: newId(),
		name: capitalizeName(row[nameColumn] ?? ''),
		externalId: idColumn < 0 ? '' : row[idColumn]?.trim() ?? '',
		sourceGroup: canonicalGroup(row[groupColumn]),
		group: canonicalGroup(row[groupColumn]),
		grade: row[gradeColumn]?.trim() ?? '',
		allTimePercent: allTimeColumn < 0 ? null : percentValue(row[allTimeColumn]),
		percent2026: percentageColumn < 0 ? null : percentValue(row[percentageColumn]),
		importedAt: new Date().toISOString()
	})).filter(member => member.name);
}

function parseSheetCsv(text, group) {
	const rows = parseCsvRows(text);
	const normalizedLabel = value => String(value ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
	const findRow = labels => rows.findIndex(row => labels.includes(normalizedLabel(row[0])));
	const findLastRow = labels => rows.reduce((found, row, index) => labels.includes(normalizedLabel(row[0])) ? index : found, -1);
	const firstRow = findRow(['first']);
	const middleRow = findRow(['middle']);
	const lastRow = findRow(['last']);
	const gradeRow = findRow(['grade']);
	const idRow = findRow(['bkmsid']);
	const allTimeRow = findRow(['alltimepercentage']);
	const percentage2026Row = findLastRow(['2026percentage']);
	if ([firstRow, middleRow, lastRow, gradeRow].some(index => index < 0)) {
		throw new Error(`${group}: expected the sheet rows named First, Middle, Last, and Grade.`);
	}
	return rows[firstRow].slice(1).map((firstName, offset) => {
		const column = offset + 1;
		const name = capitalizeName([firstName, rows[middleRow][column], rows[lastRow][column]].map(value => String(value ?? '').trim()).filter(Boolean).join(' '));
		return {
			id: newId(),
			name,
			sourceGroup: group,
			group,
			grade: rows[gradeRow][column]?.trim() ?? '',
			externalId: idRow < 0 ? '' : rows[idRow][column]?.trim() ?? '',
			allTimePercent: allTimeRow < 0 ? null : percentValue(rows[allTimeRow][column]),
			percent2026: percentage2026Row < 0 ? null : percentValue(rows[percentage2026Row][column]),
			importedAt: new Date().toISOString()
		};
	}).filter(member => member.name && !/^not in bkms$/i.test(member.name));
}

function showToast(message) {
	const toast = $('#toast');
	toast.textContent = message;
	toast.classList.add('is-visible');
	clearTimeout(toastTimer);
	toastTimer = setTimeout(() => toast.classList.remove('is-visible'), 2800);
}
function displayApp(username) {
	$('#login-view').hidden = true;
	$('#app-view').hidden = false;
	$('#account-name').textContent = username;
	$('#account-avatar').textContent = username.trim().charAt(0).toUpperCase();
	$('#welcome-name').textContent = username;
	state.members = read(STORAGE.members, []).map(member => advanceGrade(member)).map(member => classifyMember({ ...member, name: capitalizeName(member.name) })).filter(Boolean);
	state.attendance = read(STORAGE.attendance, {});
	state.reports = read(STORAGE.reports, {});
	write(STORAGE.members, state.members);
	renderAll();
	maybeCreateReports();
}
async function syncRosterMutation(action, member, previousGroup = '') {
	const url = sheetSyncUrl();
	if (!url) return false;
	const secret = localStorage.getItem(STORAGE.sheetSyncSecret)?.trim() || '';
	try {
		const response = await fetch(url, {
			method: 'POST', mode: 'cors', headers: { 'Content-Type': 'text/plain;charset=utf-8' },
			body: JSON.stringify({ secret, action, member, previousGroup })
		});
		const result = await response.json();
		if (!response.ok || !result.success) throw new Error(result.message || 'Roster sync failed');
		showToast(result.message || 'Roster synchronized.');
		return true;
	} catch (error) {
		showToast(`Saved locally. Shared sync failed: ${error.message}`);
		return false;
	}
}

async function syncRosterFromSheets() {
	const url = sheetSyncUrl();
	if (!url) return false;
	const secret = localStorage.getItem(STORAGE.sheetSyncSecret)?.trim() || '';
	try {
		const response = await fetch(url, {
			method: 'POST', mode: 'cors', cache: 'no-store',
			headers: { 'Content-Type': 'text/plain;charset=utf-8' },
			body: JSON.stringify({ secret, action: 'rosterRead', t: Date.now() })
		});
		const result = await response.json();
		if (!response.ok || !result.success) throw new Error(result.message || 'Could not load shared roster');
		if (!Array.isArray(result.members)) throw new Error('Shared roster response was invalid');
		const existing = read(STORAGE.members, []);
		const merged = result.members.map(shared => {
			const match = existing.find(member => (shared.externalId && member.externalId === shared.externalId) || member.name.toLowerCase() === shared.name.toLowerCase());
			return match ? { ...shared, id: match.id, sabhaOverride: shared.group !== shared.sourceGroup } : shared;
		});
		write(STORAGE.members, merged.map(member => advanceGrade(member)).map(member => classifyMember(member)).filter(Boolean));
		return true;
	} catch (error) {
		console.warn(error);
		return false;
	}
}

async function ensureRosterSeed() {
	const storedMembers = read(STORAGE.members, null);
	if (Array.isArray(storedMembers) && storedMembers.length) {
		localStorage.setItem(STORAGE.rosterSeed, 'restored-members-2026-12-10');
	} else {
	try {
		const response = await fetch('./restored-members.json?v=2026-12-10', { cache: 'no-store' });
		if (!response.ok) throw new Error(`Roster seed unavailable (${response.status})`);
		const members = await response.json();
		if (!Array.isArray(members) || !members.length) throw new Error('Roster seed is empty');
		write(STORAGE.members, members);
		localStorage.setItem(STORAGE.rosterSeed, 'restored-members-2026-12-10');
	} catch (error) {
		console.warn(error);
	}
	}
	await syncRosterFromSheets();
}

function displayLogin() {
	$('#app-view').hidden = true;
	$('#login-view').hidden = false;
	$('#username').focus();
}
function setAuthMode(mode) {
	state.authMode = mode;
	const isRegister = mode === 'register';
	$('#login-tab').classList.toggle('is-active', !isRegister);
	$('#register-tab').classList.toggle('is-active', isRegister);
	$('#login-tab').setAttribute('aria-selected', String(!isRegister));
	$('#register-tab').setAttribute('aria-selected', String(isRegister));
	$('#auth-submit').innerHTML = isRegister ? 'Create account <span aria-hidden="true">↗</span>' : 'Log in <span aria-hidden="true">↗</span>';
	$('#login-title').textContent = isRegister ? 'Start here.' : 'Welcome back.';
	$('#password').autocomplete = isRegister ? 'new-password' : 'current-password';
	$('#auth-message').textContent = '';
}
async function passwordHash(password, salt) {
	if (!globalThis.crypto?.subtle) throw new Error('Secure password hashing is unavailable. Open this prototype through localhost.');
	const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
	const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt: new TextEncoder().encode(salt), iterations: 120000, hash: 'SHA-256' }, key, 256);
	return [...new Uint8Array(bits)].map(byte => byte.toString(16).padStart(2, '0')).join('');
}
async function handleAuth(event) {
	event.preventDefault();
	const username = $('#username').value.trim();
	const password = $('#password').value;
	const message = $('#auth-message');
	const accounts = read(STORAGE.accounts, []);
	const existing = accounts.find(account => account.username.toLowerCase() === username.toLowerCase());
	try {
		if (state.authMode === 'register') {
			if (existing) throw new Error('That username is already registered in this browser.');
			const salt = newId();
			accounts.push({ username, salt, hash: await passwordHash(password, salt) });
			write(STORAGE.accounts, accounts);
		} else {
			if (!existing || await passwordHash(password, existing.salt) !== existing.hash) throw new Error('Username or password is not correct.');
		}
		sessionStorage.setItem(STORAGE.session, username);
		$('#auth-form').reset();
		displayApp(username);
	} catch (error) { message.textContent = error.message; }
}

function setView(view) {
	$$('.view-section').forEach(section => section.classList.toggle('is-visible', section.id === `${view}-view`));
	$$('.nav-button').forEach(button => button.classList.toggle('is-active', button.dataset.view === view));
	if (view === 'attendance') renderAttendance();
	if (view === 'balaks') renderRoster();
	if (view === 'reports') renderReports();
	window.scrollTo({ top: 0, behavior: 'smooth' });
}
function updateTodayLabel() {
	const now = new Date();
	$('#today-label').textContent = new Intl.DateTimeFormat(undefined, { weekday: 'long', month: 'long', day: 'numeric' }).format(now).toUpperCase();
}
function scheduleDailyDateUpdate() {
	updateTodayLabel();
	const now = new Date();
	const nextMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
	window.setTimeout(() => {
		updateTodayLabel();
		scheduleDailyDateUpdate();
	}, nextMidnight.getTime() - now.getTime() + 1000);
}
function renderAll() {
	const now = new Date();
	updateTodayLabel();
	$('#attendance-date').value = mostRecentSunday();
	$('#attendance-date').max = mostRecentSunday(now);
	const reportMonth = $('#report-month');
	if (!reportMonth.value) reportMonth.value = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
	$('#new-group').innerHTML = GROUPS.map(group => `<option value="${group}">${group}</option>`).join('');
	renderOverview();
	renderSabhaTabs();
	renderRoster();
	renderAttendance();
	renderReports();
}
function renderOverview() {
	$('#metric-total').textContent = state.members.length;
	$('#metric-2026').textContent = formatPercent(average(state.members.map(member => member.percent2026).filter(value => value !== null)));
	const rates2027 = state.members.map(member => memberAnnualRate(member, 2027)).filter(value => value !== null);
	$('#metric-2027').textContent = formatPercent(average(rates2027));
	const count2027 = sessions().filter(date => date.startsWith('2027-')).length;
	$('#metric-sessions').textContent = `${count2027} Sunday${count2027 === 1 ? '' : 's'} recorded`;
	const now = new Date();
	const readyMonth = Object.keys(state.reports).sort().at(-1);
	const thisMonthReady = readyMonth === `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
	$('#metric-report').textContent = thisMonthReady ? 'Ready' : 'In progress';
	$('#metric-report-detail').textContent = thisMonthReady ? 'Latest monthly report generated' : 'Generated after the last Sunday';
	$('#sabha-overview-list').innerHTML = GROUPS.map(group => `<div class="sabha-overview-row" role="button" tabindex="0" data-group="${group}"><span class="sabha-row-name">${group}</span><span class="sabha-row-count">${groupMembers(group).length} balaks</span><span class="sabha-row-arrow">→</span></div>`).join('');
	$$('.sabha-overview-row').forEach(row => {
		const openGroup = () => { state.selectedGroup = row.dataset.group; renderSabhaTabs(); setView('balaks'); };
		row.addEventListener('click', openGroup);
		row.addEventListener('keydown', event => { if (event.key === 'Enter' || event.key === ' ') openGroup(); });
	});
}

function renderSabhaTabs() {
	const options = ['All', ...GROUPS];
	$('#sabha-tabs').innerHTML = options.map(group => `<button class="sabha-tab ${state.selectedGroup === group ? 'is-active' : ''}" type="button" role="tab" aria-selected="${state.selectedGroup === group}" data-group="${group}">${group}${group === 'All' ? '' : ` · ${groupMembers(group).length}`}</button>`).join('');
	$$('.sabha-tab').forEach(button => button.addEventListener('click', () => { state.selectedGroup = button.dataset.group; renderSabhaTabs(); renderRoster(); }));
}
function renderRoster() {
	const term = $('#roster-search').value.trim().toLowerCase();
	const members = state.members.filter(member => (state.selectedGroup === 'All' || member.group === state.selectedGroup) && (member.name.toLowerCase().includes(term) || String(member.externalId ?? '').toLowerCase().includes(term))).sort((a, b) => a.name.localeCompare(b.name));
	if (!members.length) {
		$('#roster-content').innerHTML = `<div class="empty-state"><strong>${state.members.length ? 'No balaks in this view.' : 'Your five lists start here.'}</strong>${state.members.length ? 'Try another Bal Sabha or search.' : 'Import a CSV roster or add a balak to begin.'}</div>`;
		return;
	}
	$('#roster-content').innerHTML = `<table class="roster-table"><thead><tr><th>Full name</th><th>BKMS ID</th><th>Bal Sabha</th><th>Grade</th><th>All-time</th><th>2026</th><th>2027</th><th><span class="visually-hidden">Actions</span></th></tr></thead><tbody>${members.map(member => `<tr><td>${escapeHtml(member.name)}</td><td class="bkms-id-cell">${escapeHtml(member.externalId || '—')}</td><td>${escapeHtml(member.group)}</td><td>${escapeHtml(member.grade || '—')}</td><td class="percent-cell">${formatPercent(member.allTimePercent)}</td><td class="percent-cell">${formatPercent(member.percent2026)}</td><td class="percent-cell">${formatPercent(memberAnnualRate(member, 2027))}</td><td class="roster-action-cell"><button class="icon-button edit-balak-button" type="button" data-edit-id="${member.id}" aria-label="Change Sabha for ${escapeHtml(member.name)}" title="Change Sabha">Edit</button><button class="icon-button remove-balak-button" type="button" data-remove-id="${member.id}" aria-label="Remove ${escapeHtml(member.name)}" title="Remove balak">×</button></td></tr>`).join('')}</tbody></table>`;
	$$('[data-remove-id]').forEach(button => button.addEventListener('click', () => openRemoveDialog(button.dataset.removeId)));
	$$('[data-edit-id]').forEach(button => button.addEventListener('click', () => openEditDialog(button.dataset.editId)));
}
function sortedGroupsForAttendance() {
	const term = $('#attendance-search').value.trim().toLowerCase();
	return groupMembers(state.attendanceGroup).filter(member => member.name.toLowerCase().includes(term)).sort((a, b) => a.name.localeCompare(b.name));
}
function currentAttendanceDate() { return $('#attendance-date').value; }
function renderAttendanceSabhaTabs() {
	$('#attendance-sabha-tabs').innerHTML = GROUPS.map(group => {
		const members = groupMembers(group);
		const marked = members.filter(member => ['present', 'absent', 'excused'].includes(state.statuses[member.id])).length;
		return `<button class="sabha-tab attendance-sabha-tab ${state.attendanceGroup === group ? 'is-active' : ''}" type="button" role="tab" aria-selected="${state.attendanceGroup === group}" aria-label="${group}, ${marked} of ${members.length} marked" data-group="${group}"><span>${group}</span><small>${marked}/${members.length}</small></button>`;
	}).join('');
	$$('.attendance-sabha-tab').forEach(button => button.addEventListener('click', () => {
		state.attendanceGroup = button.dataset.group;
		renderAttendance();
	}));
}
function renderAttendance() {
	const date = currentAttendanceDate();
	const validSunday = Boolean(date) && new Date(`${date}T12:00:00`).getDay() === 0;
	$('#attendance-day-status').textContent = date ? (validSunday ? 'Sunday selected' : 'Attendance is Sunday-only') : '';
	$('#attendance-day-status').classList.toggle('is-sunday', validSunday);
	const saved = state.attendance[date] ?? {};
	state.statuses = { ...saved, ...state.statuses };
	const members = sortedGroupsForAttendance();
	const markedCount = state.members.filter(member => ['present', 'absent', 'excused'].includes(state.statuses[member.id])).length;
	renderAttendanceSabhaTabs();
	$('#attendance-count').textContent = `${members.length} balak${members.length === 1 ? '' : 's'} in ${state.attendanceGroup}`;
	$('#attendance-progress').textContent = `${markedCount} / ${state.members.length} marked`;
	$('#save-attendance').disabled = !validSunday || state.members.length === 0 || markedCount < state.members.length;
	$('#export-week-button').disabled = !state.attendance[date] || !validSunday;
	$('#attendance-content').innerHTML = members.length ? members.map(member => {
		const status = state.statuses[member.id] ?? '';
		return `<div class="attendance-row"><span class="attendance-name">${escapeHtml(member.name)}</span><span class="attendance-grade">${escapeHtml(member.grade || '')}</span><div class="status-toggle" role="group" aria-label="Attendance for ${escapeHtml(member.name)}"><button type="button" class="status-option ${status === 'present' ? 'is-present' : ''}" data-status="present" data-id="${member.id}" aria-pressed="${status === 'present'}">Present</button><button type="button" class="status-option ${status === 'absent' ? 'is-absent' : ''}" data-status="absent" data-id="${member.id}" aria-pressed="${status === 'absent'}">Absent</button><button type="button" class="status-option ${status === 'excused' ? 'is-excused' : ''}" data-status="excused" data-id="${member.id}" aria-pressed="${status === 'excused'}">Excused</button></div></div>`;
	}).join('') : `<div class="empty-state"><strong>${state.members.length ? `No balaks in ${state.attendanceGroup}.` : 'No roster to take attendance for.'}</strong>${state.members.length ? 'Try another Sabha or search.' : 'Import or add balaks in the roster first.'}</div>`;
	$$('.status-option').forEach(button => button.addEventListener('click', () => {
		state.statuses[button.dataset.id] = button.dataset.status;
		renderAttendance();
	}));
}
async function syncToGoogleSheets(date) {
	const url = sheetSyncUrl();
	if (!url) return;
	const secret = localStorage.getItem(STORAGE.sheetSyncSecret)?.trim() || '';
	const entries = state.members.map(member => ({
		name: member.name,
		externalId: member.externalId || '',
		group: member.group,
		status: state.statuses[member.id]
	}));
	$('#save-feedback').textContent = 'Syncing to Google Sheets...';
	try {
		const response = await fetch(url, {
			method: 'POST',
			mode: 'cors',
			headers: { 'Content-Type': 'text/plain;charset=utf-8' },
			body: JSON.stringify({ secret, date, entries })
		});
		const result = await response.json();
		if (!response.ok || !result.success) throw new Error(result.message || 'Google Sheets sync failed.');
		$('#save-feedback').textContent = `${result.message} Google Sheets updated.`;
		showToast('Google Sheets updated.');
	} catch (error) {
		$('#save-feedback').textContent = `Saved locally. Sheets sync failed: ${error.message}`;
		showToast('Saved locally, but Google Sheets sync failed.');
	}
}

function saveAttendance() {
	const date = currentAttendanceDate();
	if (!date || new Date(`${date}T12:00:00`).getDay() !== 0) { showToast('Attendance can only be recorded on Sundays.'); return; }
	if (state.members.some(member => !['present', 'absent', 'excused'].includes(state.statuses[member.id]))) { showToast('Mark every balak present, absent, or excused first.'); return; }
	state.attendance[date] = Object.fromEntries(state.members.map(member => [member.id, state.statuses[member.id]]));
	write(STORAGE.attendance, state.attendance);
	$('#save-feedback').textContent = `Saved for ${new Intl.DateTimeFormat(undefined, { month: 'long', day: 'numeric', year: 'numeric' }).format(new Date(`${date}T12:00:00`))}.`;
	renderAll();
	maybeCreateReports();
	showToast('Sunday attendance saved.');
	syncToGoogleSheets(date);
}

function renderReports() {
	const monthValue = $('#report-month').value;
	if (!monthValue) return;
	const [year, month] = monthValue.split('-').map(Number);
	const closeDate = lastSunday(year, month - 1);
	const today = dateInputValue(new Date());
	const isReady = today > closeDate;
	const report = state.reports[monthValue];
	$('#report-readiness').innerHTML = `<div class="readiness-note ${isReady ? '' : 'is-pending'}"><strong>${isReady ? (report ? 'Report ready' : 'Ready to generate') : 'Month in progress'}</strong><span>${isReady ? `Last Sunday was ${new Intl.DateTimeFormat(undefined, { month: 'long', day: 'numeric' }).format(new Date(`${closeDate}T12:00:00`))}.` : `This month's last Sunday is ${new Intl.DateTimeFormat(undefined, { month: 'long', day: 'numeric' }).format(new Date(`${closeDate}T12:00:00`))}.`}</span></div>`;
	$('#generate-report').disabled = !isReady;
	if (!report) {
		$('#report-content').innerHTML = `<div class="empty-state"><strong>${isReady ? 'No report generated yet.' : 'This report will be ready after the last Sunday.'}</strong>${isReady ? 'Generate the month summary for all five Bal Sabhas.' : 'Attendance can still be updated until the month closes.'}</div>`;
		return;
	}
	$('#report-content').innerHTML = GROUPS.map(group => {
		const groupReport = report.groups[group];
		return `<article class="report-card"><header><h2>${group}</h2><span class="report-rate">${formatPercent(groupReport.rate)}</span></header><div class="report-statline"><span><strong>${groupReport.presentSessions}</strong> / ${groupReport.eligibleSessions} eligible check-ins</span><span><strong>${groupReport.memberCount}</strong> balaks</span></div><p class="report-list-title">PERFECT ATTENDANCE</p><p class="report-names">${groupReport.perfect.length ? groupReport.perfect.map(name => escapeHtml(capitalizeName(name))).join(', ') : '<span class="report-empty">No one this month</span>'}</p><p class="report-list-title">RETURNING AFTER 4+ MISSED SUNDAYS</p><p class="report-names">${groupReport.returning.length ? groupReport.returning.map(name => escapeHtml(capitalizeName(name))).join(', ') : '<span class="report-empty">No returns identified</span>'}</p></article>`;
	}).join('');
}
function buildReport(monthValue) {
	const reportDates = sessions().filter(date => date.startsWith(`${monthValue}-`));
	const groups = {};
	for (const group of GROUPS) {
		const members = groupMembers(group);
		const perfect = [];
		const returning = [];
		let presentSessions = 0;
		let eligibleSessions = 0;
		for (const member of members) {
			const presentDates = reportDates.filter(date => state.attendance[date]?.[member.id] === 'present');
			const memberEligibleDates = reportDates.filter(date => ['present', 'absent'].includes(state.attendance[date]?.[member.id]));
			const attended = presentDates.length;
			presentSessions += attended;
			eligibleSessions += memberEligibleDates.length;
			if (memberEligibleDates.length && attended === memberEligibleDates.length) perfect.push(member.name);
			const firstPresent = presentDates[0];
			if (firstPresent) {
				const earlierDates = sessions().filter(date => date < firstPresent).slice(-4);
				if (earlierDates.length === 4 && earlierDates.every(date => state.attendance[date]?.[member.id] === 'absent')) returning.push(member.name);
			}
		}
		groups[group] = { memberCount: members.length, presentSessions, eligibleSessions, rate: eligibleSessions ? presentSessions / eligibleSessions * 100 : null, perfect, returning };
	}
	return { month: monthValue, createdAt: new Date().toISOString(), sessions: reportDates.length, groups };
}
function maybeCreateReports() {
	const today = dateInputValue(new Date());
	const eligibleMonths = new Set(sessions().map(date => date.slice(0, 7)));
	const current = new Date();
	for (let index = 0; index < 24; index += 1) {
		const monthDate = new Date(current.getFullYear(), current.getMonth() - index, 1);
		const value = `${monthDate.getFullYear()}-${String(monthDate.getMonth() + 1).padStart(2, '0')}`;
		if (today > lastSunday(monthDate.getFullYear(), monthDate.getMonth()) && eligibleMonths.has(value) && !state.reports[value]) {
			state.reports[value] = buildReport(value);
		}
	}
	write(STORAGE.reports, state.reports);
	renderOverview();
	renderReports();
}
function generateSelectedReport() {
	const monthValue = $('#report-month').value;
	const [year, month] = monthValue.split('-').map(Number);
	if (dateInputValue(new Date()) <= lastSunday(year, month - 1)) return;
	state.reports[monthValue] = buildReport(monthValue);
	write(STORAGE.reports, state.reports);
	renderOverview();
	renderReports();
	showToast('Monthly report generated for all five Bal Sabhas.');
}

async function importRoster(file) {
	const message = $('#import-message');
	message.classList.remove('is-error');
	try {
		const imported = parseCsv(await file.text());
		message.textContent = mergeImportedMembers(imported);
	} catch (error) { message.textContent = error.message; message.classList.add('is-error'); }
	$('#roster-file').value = '';
}

function mergeImportedMembers(imported) {
	const classified = imported.map(classifyMember);
	const included = classified.filter(Boolean);
	const excluded = imported.length - included.length;
	if (!included.length) throw new Error('No balaks matched the five Bal Sabha lists. Check the sheet tab and grade values.');
	for (const member of included) {
		const existing = state.members.find(current => member.externalId && current.externalId === member.externalId)
			?? state.members.find(current => current.name.toLowerCase() === member.name.toLowerCase() && current.grade === member.grade && current.sourceGroup === member.sourceGroup);
		if (existing) member.id = existing.id;
	}
	const importedIds = new Set(included.map(member => member.id));
	state.members = [...state.members.filter(member => !importedIds.has(member.id)), ...included];
	write(STORAGE.members, state.members);
	state.selectedGroup = 'All';
	renderAll();
	showToast('Roster imported and classified.');
	return `${included.length} balaks imported. ${excluded} grade 8 or unrecognized rows excluded.`;
}

async function importSheetCSVs(event) {
	event.preventDefault();
	const message = $('#sheet-import-message');
	message.textContent = '';
	message.classList.remove('is-error');
	try {
		const selected = $$('.sheet-file-input').filter(input => input.files?.[0]);
		if (!selected.length) throw new Error('Choose at least one Bal Sabha tab CSV.');
		const imported = [];
		for (const input of selected) imported.push(...parseSheetCsv(await input.files[0].text(), input.dataset.group));
		message.textContent = mergeImportedMembers(imported);
		$$('.sheet-file-input').forEach(input => { input.value = ''; });
		$('#sheet-import-dialog').close();
		$('#import-message').textContent = message.textContent;
	} catch (error) { message.textContent = error.message; message.classList.add('is-error'); }
}
function openEditDialog(memberId) {
	const member = state.members.find(current => current.id === memberId);
	if (!member) return;
	state.pendingEditId = memberId;
	$('#edit-balak-copy').textContent = `Choose the Bal Sabha for ${member.name}.`;
	$('#edit-balak-group').value = member.group;
	$('#edit-balak-dialog').showModal();
}

async function saveMemberSabha(event) {
	event.preventDefault();
	const member = state.members.find(current => current.id === state.pendingEditId);
	if (!member) return;
	const previousGroup = member.group;
	const group = $('#edit-balak-group').value;
	member.group = group;
	member.sourceGroup = group;
	member.sabhaOverride = true;
	write(STORAGE.members, state.members);
	state.pendingEditId = '';
	$('#edit-balak-dialog').close();
	renderAll();
	await syncRosterMutation('rosterUpdate', member, previousGroup);
}

function openRemoveDialog(memberId) {
	const member = state.members.find(current => current.id === memberId);
	if (!member) return;
	state.pendingRemoveId = memberId;
	$('#remove-balak-copy').textContent = `Remove ${member.name} from the local roster and attendance records?`;
	$('#remove-balak-dialog').showModal();
}

async function removeMember(event) {
	event.preventDefault();
	const member = state.members.find(current => current.id === state.pendingRemoveId);
	if (!member) return;
	state.members = state.members.filter(current => current.id !== member.id);
	for (const date of Object.keys(state.attendance)) {
		delete state.attendance[date][member.id];
		if (!Object.keys(state.attendance[date]).length) delete state.attendance[date];
	}
	delete state.statuses[member.id];
	write(STORAGE.members, state.members);
	write(STORAGE.attendance, state.attendance);
	state.pendingRemoveId = '';
	$('#remove-balak-dialog').close();
	renderAll();
	maybeCreateReports();
	await syncRosterMutation('rosterRemove', member);
}

async function addMember(event) {
	event.preventDefault();
	const member = {
		id: newId(), name: capitalizeName($('#new-name').value), group: $('#new-group').value, sourceGroup: $('#new-group').value,
		grade: $('#new-grade').value.trim(), externalId: $('#new-bkms-id').value.trim(), percent2026: percentValue($('#new-percentage').value)
	};
	state.members.push(member);
	write(STORAGE.members, state.members);
	state.selectedGroup = member.group;
	$('#add-dialog').close();
	$('#add-balak-form').reset();
	renderAll();
	await syncRosterMutation('rosterAdd', member);
}
function exportWeek() {
	const date = currentAttendanceDate();
	const statuses = state.attendance[date];
	if (!statuses) return;
	const rows = [['Date', 'Full Name', 'Bal Sabha', 'Grade', 'Attendance'], ...state.members.map(member => [date, member.name, member.group, member.grade, statuses[member.id] === 'present' ? 'Present' : statuses[member.id] === 'excused' ? 'Excused' : 'Absent'])];
	const csv = rows.map(row => row.map(value => `"${String(value ?? '').replaceAll('"', '""')}"`).join(',')).join('\r\n');
	const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
	const anchor = document.createElement('a');
	anchor.href = url;
	anchor.download = `bal-sabha-attendance-${date}.csv`;
	anchor.click();
	URL.revokeObjectURL(url);
}

function bindEvents() {
	$('#login-tab').addEventListener('click', () => setAuthMode('login'));
	$('#register-tab').addEventListener('click', () => setAuthMode('register'));
	$('#auth-form').addEventListener('submit', handleAuth);
	$('#logout-button').addEventListener('click', () => { sessionStorage.removeItem(STORAGE.session); displayLogin(); });
	$$('.nav-button').forEach(button => button.addEventListener('click', () => setView(button.dataset.view)));
	$$('[data-go]').forEach(button => button.addEventListener('click', () => setView(button.dataset.go)));
	$('#attendance-date').addEventListener('change', () => { state.statuses = { ...(state.attendance[currentAttendanceDate()] ?? {}) }; renderAttendance(); });
	$('#attendance-search').addEventListener('input', renderAttendance);
	$('#save-attendance').addEventListener('click', saveAttendance);
	$('#sheet-sync-settings').addEventListener('click', () => {
		$('#sheet-sync-url').value = sheetSyncUrl();
		$('#sheet-sync-secret').value = localStorage.getItem(STORAGE.sheetSyncSecret) || '';
		$('#sheet-sync-dialog').showModal();
	});
	$('#sheet-sync-form').addEventListener('submit', event => {
		event.preventDefault();
		localStorage.setItem(STORAGE.sheetSyncUrl, $('#sheet-sync-url').value.trim());
		if ($('#sheet-sync-secret').value) localStorage.setItem(STORAGE.sheetSyncSecret, $('#sheet-sync-secret').value);
		else localStorage.removeItem(STORAGE.sheetSyncSecret);
		$('#sheet-sync-dialog').close();
		showToast('Google Sheets sync settings saved.');
	});
	$('#sheet-sync-dialog .close-dialog').addEventListener('click', () => $('#sheet-sync-dialog').close());
	$('#mark-all-absent').addEventListener('click', () => { groupMembers(state.attendanceGroup).forEach(member => { state.statuses[member.id] = 'absent'; }); renderAttendance(); });
	$('#export-week-button').addEventListener('click', exportWeek);
	$('#roster-search').addEventListener('input', renderRoster);
	$('#import-roster-button').addEventListener('click', () => $('#roster-file').click());
	$('#roster-file').addEventListener('change', event => { if (event.target.files?.[0]) importRoster(event.target.files[0]); });
	$('#import-sheet-button').addEventListener('click', () => $('#sheet-import-dialog').showModal());
	$('#sheet-import-form').addEventListener('submit', importSheetCSVs);
	$$('[data-close="sheet-import-dialog"]').forEach(button => button.addEventListener('click', () => $('#sheet-import-dialog').close()));
	$('#add-balak-button').addEventListener('click', () => $('#add-dialog').showModal());
	$('#add-dialog .close-dialog').addEventListener('click', () => $('#add-dialog').close());
	$('#add-balak-form').addEventListener('submit', addMember);
	$('#remove-balak-form').addEventListener('submit', removeMember);
	$('#edit-balak-form').addEventListener('submit', saveMemberSabha);
	$$('#edit-balak-dialog .close-dialog').forEach(button => button.addEventListener('click', () => {
		state.pendingEditId = '';
		$('#edit-balak-dialog').close();
	}));
	$$('#remove-balak-dialog .close-dialog').forEach(button => button.addEventListener('click', () => {
		state.pendingRemoveId = '';
		$('#remove-balak-dialog').close();
	}));
	$('#report-month').addEventListener('change', renderReports);
	$('#generate-report').addEventListener('click', generateSelectedReport);
}

bindEvents();
scheduleDailyDateUpdate();
document.addEventListener('visibilitychange', () => {
	if (!document.hidden) updateTodayLabel();
});
ensureRosterSeed().finally(() => {
	if (sessionStorage.getItem(STORAGE.session)) displayApp(sessionStorage.getItem(STORAGE.session));
	else displayLogin();
	if (sheetSyncUrl()) {
		setInterval(() => { syncRosterFromSheets().then(changed => { if (changed && sessionStorage.getItem(STORAGE.session)) displayApp(sessionStorage.getItem(STORAGE.session)); }); }, 60000);
	}
});

if ('serviceWorker' in navigator) {
	window.addEventListener('load', () => {
		navigator.serviceWorker.register('./service-worker.js').catch(error => console.error('Service worker registration failed:', error));
	});
}
