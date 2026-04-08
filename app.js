/* ── STATE ──────────────────────────────────────────────────────── */
let TOKEN = null;
let DOMAIN = 'platform.zone01.gr';

/* ── INIT ───────────────────────────────────────────────────────── */
document.addEventListener('DOMContentLoaded', () => {
  ['identifier', 'password'].forEach(id =>
    document.getElementById(id).addEventListener('keydown', e => {
      if (e.key === 'Enter') login();
    })
  );
});

/* ── AUTH ───────────────────────────────────────────────────────── */
async function login() {
  const id = document.getElementById('identifier').value.trim();
  const pw = document.getElementById('password').value;
  const dom = document.getElementById('domain-input').value.trim();
  const errEl = document.getElementById('error-msg');
  const btn = document.getElementById('login-btn');

  errEl.style.display = 'none';
  if (!id || !pw) { showError('Please fill in all fields.'); return; }
  if (!dom) { showError('Please enter your school domain.'); return; }
  DOMAIN = dom;

  btn.disabled = true;
  btn.textContent = 'Signing in...';

  try {
    const res = await fetch(`https://${DOMAIN}/api/auth/signin`, {
      method: 'POST',
      headers: { 'Authorization': `Basic ${btoa(`${id}:${pw}`)}` }
    });

    if (!res.ok) {
      throw new Error(
        res.status === 401
          ? 'Invalid credentials. Check your username/email and password.'
          : `Login failed (${res.status}). Check your domain.`
      );
    }

    let body = await res.json();
    if (typeof body === 'object' && body !== null) {
      body = body.token || body.access_token || body.jwt || Object.values(body)[0];
    }
    TOKEN = String(body).replace(/^"|"$/g, '');
    showProfile();
  } catch (e) {
    showError(e.message);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Sign In →';
  }
}

function showError(msg) {
  const el = document.getElementById('error-msg');
  el.textContent = msg;
  el.style.display = 'block';
}

function logout() {
  TOKEN = null;
  document.getElementById('profile-page').style.display = 'none';
  document.getElementById('login-page').style.display = 'flex';
  document.getElementById('identifier').value = '';
  document.getElementById('password').value = '';
}

/* ── GRAPHQL ────────────────────────────────────────────────────── */
async function gql(query) {
  const res = await fetch(`https://${DOMAIN}/api/graphql-engine/v1/graphql`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${TOKEN}`
    },
    body: JSON.stringify({ query })
  });
  const data = await res.json();
  if (data.errors) throw new Error(data.errors[0].message);
  return data.data;
}

/* ── LOAD PROFILE ───────────────────────────────────────────────── */
async function showProfile() {
  document.getElementById('login-page').style.display = 'none';
  document.getElementById('profile-page').style.display = 'block';
  setLoading(true, 'Decoding token...');

  try {
    // Parse JWT to get userId
    const payload = JSON.parse(atob(TOKEN.split('.')[1]));
    const claims = payload['https://hasura.io/jwt/claims'] || {};
    const userId = parseInt(claims['x-hasura-user-id'] || payload.sub);
    if (!userId) throw new Error('Could not extract user ID from token');

    setLoading(true, 'Fetching user info...');

    const userRes = await gql(`{
      user(where: {id: {_eq: ${userId}}}) {
        id login campus createdAt attrs auditRatio totalUp totalDown
      }
    }`);
    const user = userRes.user[0];
    if (!user) throw new Error('User not found');

    setLoading(true, 'Fetching XP transactions...');

    const xpRes = await gql(`{
      transaction(
        where: { userId: {_eq: ${userId}}, type: {_eq: "xp"} }
        order_by: { createdAt: asc }
      ) {
        amount createdAt path
        object { name type }
      }
    }`);
    const xpTxns = xpRes.transaction || [];

    setLoading(true, 'Fetching progress...');

    const progRes = await gql(`{
      progress(
        where: { userId: {_eq: ${userId}}, isDone: {_eq: true} }
        order_by: { updatedAt: desc }
        limit: 50
      ) {
        id grade updatedAt path
        object { name type }
      }
    }`);
    const progresses = progRes.progress || [];

    setLoading(true, 'Fetching skills & level...');

    const [skillRes, levelRes] = await Promise.all([
      // Skills are stored as transactions with type = "skill_<name>"
      // We want the LATEST (max) amount per skill type — take all, group in JS
      gql(`{
        transaction(
          where: {
            userId: {_eq: ${userId}},
            type: {_ilike: "skill_%"}
          }
          order_by: { createdAt: desc }
        ) {
          type
          amount
        }
      }`).catch(() => ({ transaction: [] })),

      gql(`{
        transaction(
          where: { userId: {_eq: ${userId}}, type: {_eq: "level"} }
          order_by: { amount: desc }
          limit: 1
        ) { amount }
      }`).catch(() => ({ transaction: [] }))
    ]);

    // Group skill transactions: keep the HIGHEST amount seen per skill type
    // (the platform keeps updating the same skill type over time)
    const skillMap = {};
    (skillRes.transaction || []).forEach(t => {
      const key = t.type; // e.g. "skill_go", "skill_prog"
      if (!skillMap[key] || t.amount > skillMap[key]) {
        skillMap[key] = t.amount;
      }
    });

    // Convert to { name, amount } — strip the "skill_" prefix for display
    const userSkills = Object.entries(skillMap)
      .map(([type, amount]) => ({
        amount,
        skill: { name: type.replace(/^skill_/, ''), type }
      }))
      .sort((a, b) => b.amount - a.amount);

    // Determine level: from level transaction, or estimate from XP
    const levelTxn = levelRes.transaction?.[0];
    const totalXP = xpTxns.reduce((s, t) => s + (t.amount || 0), 0);
    const userLevel = levelTxn?.amount ?? estimateLevelFromXP(totalXP);

    setLoading(true, 'Rendering...');

    renderHero(user);
    renderStats(user, xpTxns, progresses);
    renderXPChart(xpTxns);
    renderRatioChart(progresses);
    renderProjectChart(xpTxns);
    renderAuditBars(user);
    renderLevelDonut(userLevel, totalXP);
    renderSkillsChart(userSkills);
    renderActivity(progresses);

  } catch (e) {
    console.error(e);
    document.getElementById('user-name').textContent = '⚠ ' + e.message;
  } finally {
    setLoading(false);
  }
}

function setLoading(on, text) {
  const el = document.getElementById('loading');
  el.style.display = on ? 'flex' : 'none';
  if (text) document.getElementById('loading-text').textContent = text;
}

/* ── HELPERS ────────────────────────────────────────────────────── */
function fmtXP(v) {
  if (v == null || v === 0) return '0';
  if (v >= 1_000_000) return (v / 1_000_000).toFixed(2) + ' MB';
  if (v >= 1000) return (v / 1000).toFixed(1) + ' kB';
  return v + ' B';
}

/* ── RENDER: Hero ───────────────────────────────────────────────── */
function renderHero(user) {
  let firstName = '', lastName = '';
  try {
    const a = typeof user.attrs === 'string' ? JSON.parse(user.attrs) : (user.attrs || {});
    firstName = a.firstName || a.first_name || '';
    lastName = a.lastName || a.last_name || '';
  } catch { }

  const displayName = (firstName || lastName)
    ? `${firstName} ${lastName}`.trim()
    : user.login;

  document.getElementById('user-name').textContent = displayName;
  document.getElementById('user-campus').textContent = user.campus || '—';
  document.getElementById('user-joined').textContent = new Date(user.createdAt).getFullYear();
  document.getElementById('user-login').textContent = '@' + user.login;

  const initials = displayName
    .split(' ')
    .map(w => w[0] || '')
    .join('')
    .slice(0, 2)
    .toUpperCase() || user.login[0].toUpperCase();

  document.getElementById('avatar-initials').textContent = initials;
}

/* ── RENDER: Stats ──────────────────────────────────────────────── */
function renderStats(user, xpTxns, progresses) {
  const totalXP = xpTxns.reduce((s, t) => s + (t.amount || 0), 0);
  document.getElementById('stat-xp').textContent = fmtXP(totalXP);
  document.getElementById('stat-xp-sub').textContent = `${xpTxns.length} XP transactions`;

  const ratio = user.auditRatio;
  document.getElementById('stat-audit').textContent = ratio != null ? Number(ratio).toFixed(2) : '—';
  document.getElementById('stat-audit-sub').textContent =
    `↑ ${fmtXP(user.totalUp || 0)}  /  ↓ ${fmtXP(user.totalDown || 0)}`;

  document.getElementById('stat-projects').textContent = progresses.length;

  const graded = progresses.filter(p => p.grade != null);
  const passed = graded.filter(p => p.grade >= 1).length;
  const rate = graded.length ? Math.round((passed / graded.length) * 100) : 0;
  document.getElementById('stat-pass-rate').textContent = rate + '%';
}

/* ── RENDER: XP Per Month (grouped bar + cumulative line) ───────── */
function renderXPChart(transactions) {
  const svg = document.getElementById('xp-chart');
  if (!transactions.length) { svg.innerHTML = noData(250, 100); return; }

  // Group XP by YYYY-MM
  const monthMap = {};
  transactions.forEach(t => {
    const d = new Date(t.createdAt);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    monthMap[key] = (monthMap[key] || 0) + (t.amount || 0);
  });

  // Sort months chronologically
  const months = Object.keys(monthMap).sort();
  const xpPerMonth = months.map(m => monthMap[m]);

  // Build cumulative totals for the line overlay
  let cum = 0;
  const cumulative = xpPerMonth.map(v => (cum += v));

  const W = 500, H = 200;
  const pad = { top: 24, right: 24, bottom: 38, left: 58 };
  const chartW = W - pad.left - pad.right;
  const chartH = H - pad.top - pad.bottom;

  const maxBar = Math.max(...xpPerMonth);
  const maxCum = cumulative[cumulative.length - 1];
  const n = months.length;
  const barW = (chartW / n) * 0.6;
  const barGap = chartW / n;

  const bx = i => pad.left + i * barGap + (barGap - barW) / 2;
  const by = v => pad.top + chartH - (v / maxBar) * chartH;
  const lx = i => pad.left + i * barGap + barGap / 2;
  const ly = v => pad.top + chartH - (v / maxCum) * chartH;

  let html = `
    <defs>
      <linearGradient id="bargrad" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#7c3aed" stop-opacity="0.9"/>
        <stop offset="100%" stop-color="#5b21b6" stop-opacity="0.6"/>
      </linearGradient>
      <linearGradient id="linegrad" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#06b6d4" stop-opacity="0.25"/>
        <stop offset="100%" stop-color="#06b6d4" stop-opacity="0.02"/>
      </linearGradient>
    </defs>`;

  // Y grid lines (based on bar scale)
  [0, 0.25, 0.5, 0.75, 1].forEach(t => {
    const y = pad.top + chartH - t * chartH;
    html += `<line x1="${pad.left}" y1="${y.toFixed(1)}" x2="${W - pad.right}" y2="${y.toFixed(1)}" stroke="#2a2a3a" stroke-width="1" stroke-dasharray="${t === 0 ? '0' : '3,3'}"/>`;
    if (t > 0) html += `<text x="${pad.left - 5}" y="${(y + 4).toFixed(1)}" fill="#6b6b80" font-size="9" text-anchor="end">${fmtXP(maxBar * t)}</text>`;
  });

  // Bars (XP per month)
  xpPerMonth.forEach((xp, i) => {
    const x = bx(i);
    const bh = (xp / maxBar) * chartH;
    const y = pad.top + chartH - bh;
    html += `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${bh.toFixed(1)}" fill="url(#bargrad)" rx="2"/>`;
  });

  // Cumulative line area fill
  const lineArea =
    `M${lx(0).toFixed(1)},${(pad.top + chartH)} ` +
    cumulative.map((v, i) => `L${lx(i).toFixed(1)},${ly(v).toFixed(1)}`).join(' ') +
    ` L${lx(n - 1).toFixed(1)},${(pad.top + chartH)} Z`;
  html += `<path d="${lineArea}" fill="url(#linegrad)"/>`;

  // Cumulative line
  const linePath = cumulative
    .map((v, i) => `${i === 0 ? 'M' : 'L'}${lx(i).toFixed(1)},${ly(v).toFixed(1)}`)
    .join(' ');
  html += `<path d="${linePath}" fill="none" stroke="#06b6d4" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>`;

  // Dots on cumulative line
  cumulative.forEach((v, i) => {
    html += `<circle cx="${lx(i).toFixed(1)}" cy="${ly(v).toFixed(1)}" r="2.5" fill="#06b6d4" stroke="#111118" stroke-width="1.5"/>`;
  });

  // X axis labels — show every Nth label to avoid crowding
  const step = Math.ceil(n / 8);
  months.forEach((m, i) => {
    if (i % step !== 0 && i !== n - 1) return;
    const [yr, mo] = m.split('-');
    const lbl = new Date(+yr, +mo - 1).toLocaleDateString('en', { month: 'short', year: '2-digit' });
    html += `<text x="${lx(i).toFixed(1)}" y="${H - 6}" fill="#6b6b80" font-size="9" text-anchor="middle">${lbl}</text>`;
  });

  // Legend
  html += `<rect x="${pad.left}" y="4" width="8" height="8" rx="1" fill="url(#bargrad)"/>`;
  html += `<text x="${pad.left + 11}" y="12" fill="#6b6b80" font-size="8">XP / month</text>`;
  html += `<line x1="${pad.left + 72}" y1="8" x2="${pad.left + 84}" y2="8" stroke="#06b6d4" stroke-width="1.5"/>`;
  html += `<circle cx="${pad.left + 78}" cy="8" r="2" fill="#06b6d4"/>`;
  html += `<text x="${pad.left + 87}" y="12" fill="#6b6b80" font-size="8">Cumulative</text>`;

  svg.innerHTML = html;
}

/* ── RENDER: Pass/Fail Donut ────────────────────────────────────── */
function renderRatioChart(progresses) {
  const svg = document.getElementById('ratio-chart');
  const graded = progresses.filter(p => p.grade != null);
  const passed = graded.filter(p => p.grade >= 1).length;
  const failed = graded.length - passed;
  const total = graded.length;

  if (!total) { svg.innerHTML = noData(250, 100); return; }

  const W = 500, H = 200, cx = 160, cy = 100, R = 72, ri = 48;

  function slice(sa, ea) {
    const x1 = cx + Math.cos(sa - Math.PI / 2) * R, y1 = cy + Math.sin(sa - Math.PI / 2) * R;
    const x2 = cx + Math.cos(ea - Math.PI / 2) * R, y2 = cy + Math.sin(ea - Math.PI / 2) * R;
    const xi1 = cx + Math.cos(ea - Math.PI / 2) * ri, yi1 = cy + Math.sin(ea - Math.PI / 2) * ri;
    const xi2 = cx + Math.cos(sa - Math.PI / 2) * ri, yi2 = cy + Math.sin(sa - Math.PI / 2) * ri;
    const lg = (ea - sa) > Math.PI ? 1 : 0;
    return `M${x1},${y1} A${R},${R} 0 ${lg},1 ${x2},${y2} L${xi1},${yi1} A${ri},${ri} 0 ${lg},0 ${xi2},${yi2} Z`;
  }

  const passA = (passed / total) * Math.PI * 2;
  let html = '';
  if (passed > 0) html += `<path d="${slice(0, passA)}" fill="#10b981" opacity="0.9"/>`;
  if (failed > 0) html += `<path d="${slice(passA, Math.PI * 2)}" fill="#ef4444" opacity="0.85"/>`;

  html += `<text x="${cx}" y="${cy - 7}" fill="#e8e8f0" font-size="22" font-family="Syne,sans-serif" font-weight="800" text-anchor="middle">${Math.round(passed / total * 100)}%</text>`;
  html += `<text x="${cx}" y="${cy + 12}" fill="#6b6b80" font-size="9" text-anchor="middle">PASS RATE</text>`;

  const lx = 285, ly = cy - 38;
  html += `<rect x="${lx}" y="${ly}" width="10" height="10" rx="2" fill="#10b981"/>`;
  html += `<text x="${lx + 14}" y="${ly + 9}" fill="#e8e8f0" font-size="11">Passed — ${passed}</text>`;
  html += `<rect x="${lx}" y="${ly + 22}" width="10" height="10" rx="2" fill="#ef4444"/>`;
  html += `<text x="${lx + 14}" y="${ly + 31}" fill="#e8e8f0" font-size="11">Failed — ${failed}</text>`;
  html += `<line x1="${lx}" y1="${ly + 46}" x2="${lx + 130}" y2="${ly + 46}" stroke="#2a2a3a" stroke-width="1"/>`;
  html += `<text x="${lx}" y="${ly + 60}" fill="#6b6b80" font-size="10">Total: ${total}</text>`;

  svg.innerHTML = html;
}

/* ── RENDER: XP by Project Bar Chart ───────────────────────────── */
function renderProjectChart(transactions) {
  const svg = document.getElementById('project-chart');
  if (!transactions.length) { svg.innerHTML = noData(500, 110); return; }

  // Aggregate XP per project name
  const map = {};
  transactions.forEach(t => {
    const name = t.object?.name || t.path?.split('/').pop() || 'unknown';
    map[name] = (map[name] || 0) + (t.amount || 0);
  });

  const sorted = Object.entries(map).sort((a, b) => b[1] - a[1]).slice(0, 10);
  const maxXP = sorted[0][1];

  const W = 1000, H = 220;
  const pad = { top: 15, right: 20, bottom: 72, left: 20 };
  const bwFull = (W - pad.left - pad.right) / sorted.length;
  const gap = bwFull * 0.22;
  const bw = bwFull - gap;
  const colors = [
    '#7c3aed', '#6d28d9', '#5b21b6', '#4c1d95',
    '#06b6d4', '#0891b2', '#0e7490',
    '#10b981', '#059669', '#f59e0b'
  ];

  let html = '';
  sorted.forEach(([name, xp], i) => {
    const bh = (xp / maxXP) * (H - pad.top - pad.bottom);
    const x = pad.left + i * bwFull + gap / 2;
    const y = H - pad.bottom - bh;
    const short = name.length > 14 ? name.slice(0, 13) + '…' : name;

    html += `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${bw.toFixed(1)}" height="${bh.toFixed(1)}" fill="${colors[i % colors.length]}" rx="3" opacity="0.88"/>`;
    if (bh > 22) {
      html += `<text x="${(x + bw / 2).toFixed(1)}" y="${(y + 15).toFixed(1)}" fill="white" font-size="9" text-anchor="middle">${fmtXP(xp)}</text>`;
    }
    html += `<text transform="translate(${(x + bw / 2).toFixed(1)},${H - pad.bottom + 10}) rotate(38)" fill="#6b6b80" font-size="10">${short}</text>`;
  });

  svg.innerHTML = html;
}

/* ── SKILL CATEGORY MAPS ────────────────────────────────────────── */
const SKILL_CATEGORIES = {
  highest: {
    label: 'Highest Skills',
    color: '#7c3aed',
    colorLight: '#a78bfa',
    keys: ['prog', 'algo', 'sys-admin', 'front-end', 'back-end', 'stats', 'ai', 'game', 'tcp']
  },
  tech: {
    label: 'Technologies',
    color: '#06b6d4',
    colorLight: '#67e8f9',
    keys: ['go', 'js', 'html', 'css', 'unix', 'docker', 'sql', 'c', 'python', 'django', 'git']
  }
};

/* ── RENDER: Skills Distribution — dual radar ───────────────────── */
function renderSkillsChart(userSkills) {
  const container = document.getElementById('skills-grid');

  if (!userSkills.length) {
    container.innerHTML = `<div style="color:var(--muted);font-size:0.8rem;padding:1rem">
      No skill transactions found. Make sure you have completed some projects.</div>`;
    return;
  }

  // Build lookup: skill name → amount
  const lookup = {};
  userSkills.forEach(s => {
    lookup[s.skill.name.toLowerCase()] = s.amount;
  });

  // Filter each category to only skills the user actually HAS
  const highestSkills = SKILL_CATEGORIES.highest.keys
    .filter(k => lookup[k] !== undefined)
    .map(k => ({ name: k, amount: lookup[k] }));

  const techSkills = SKILL_CATEGORIES.tech.keys
    .filter(k => lookup[k] !== undefined)
    .map(k => ({ name: k, amount: lookup[k] }));

  const uid = Date.now();
  let html = '';

  html += buildRadarDefs(uid, 'highest', '#7c3aed', '#4c1d95');
  html += buildRadarDefs(uid, 'tech', '#06b6d4', '#0e7490');

  // ── Two side-by-side radar panels ──────────────────────────────
  const PW = 340, PH = 430; // extra height for legend below chart
  const totalW = PW * 2 + 20;

  html += buildRadarPanel(
    highestSkills, uid, 'highest',
    SKILL_CATEGORIES.highest.label,
    '#7c3aed', '#a78bfa',
    PW, PH, 0
  );

  html += buildRadarPanel(
    techSkills, uid, 'tech',
    SKILL_CATEGORIES.tech.label,
    '#06b6d4', '#67e8f9',
    PW, PH, PW + 20
  );

  // ── Build the all-skills HTML tables (3 columns) ────────────────
  const allSkills = [...userSkills].sort((a, b) => b.amount - a.amount);
  const maxAmt = allSkills[0]?.amount || 1;

  // Split into 3 roughly equal columns
  const colSize = Math.ceil(allSkills.length / 3);
  const col1 = allSkills.slice(0, colSize);
  const col2 = allSkills.slice(colSize, colSize * 2);
  const col3 = allSkills.slice(colSize * 2);

  function buildSkillRow(s) {
    const isTech = SKILL_CATEGORIES.tech.keys.includes(s.skill.name.toLowerCase());
    const color = isTech ? '#06b6d4' : '#7c3aed';
    const pct = Math.round((s.amount / maxAmt) * 100);
    return `
      <tr>
        <td style="padding:5px 8px;color:#e8e8f0;font-family:'DM Mono',monospace;font-size:0.8rem;white-space:nowrap">
          <span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:${color};margin-right:6px;vertical-align:middle;flex-shrink:0"></span>${s.skill.name}
        </td>
        <td style="padding:5px 8px;width:100%">
          <div style="display:flex;align-items:center;gap:6px">
            <div style="flex:1;height:6px;background:#1a1a24;border-radius:3px;overflow:hidden;min-width:40px">
              <div style="height:100%;width:${pct}%;background:${color};border-radius:3px;opacity:0.85;transition:width 0.8s ease"></div>
            </div>
            <span style="color:#6b6b80;font-size:0.72rem;font-family:'DM Mono',monospace;min-width:24px;text-align:right">${s.amount}</span>
          </div>
        </td>
      </tr>`;
  }

  function buildSkillTable(skills, title) {
    if (!skills.length) return '';
    return `
      <div style="flex:1;min-width:0;background:#111118;border:1px solid #2a2a3a;border-radius:10px;overflow:hidden">
        <div style="padding:8px 12px;border-bottom:1px solid #2a2a3a;background:#0f0f16">
          <span style="font-family:'Syne',sans-serif;font-size:0.7rem;font-weight:700;color:#6b6b80;text-transform:uppercase;letter-spacing:0.1em">${title}</span>
        </div>
        <table style="width:100%;border-collapse:collapse">
          <tbody>${skills.map(buildSkillRow).join('')}</tbody>
        </table>
      </div>`;
  }

  const skillTablesHtml = `
    <div style="margin-top:16px;padding:0 2px">
      <div style="font-family:'Syne',sans-serif;font-size:0.7rem;font-weight:700;color:#6b6b80;
                  text-transform:uppercase;letter-spacing:0.1em;margin-bottom:10px">
        All Skills
      </div>
      <div style="display:flex;gap:12px;align-items:flex-start">
        ${buildSkillTable(col1, `#1 – #${col1.length}`)}
        ${buildSkillTable(col2, `#${col1.length + 1} – #${col1.length + col2.length}`)}
        ${buildSkillTable(col3, `#${col1.length + col2.length + 1} – #${allSkills.length}`)}
      </div>
    </div>`;

  container.innerHTML = `
    <div style="width:100%;overflow-x:auto">
      <svg width="100%" viewBox="0 0 ${totalW} ${PH}"
           style="overflow:visible;min-width:300px;display:block">
        ${html}
      </svg>
    </div>
    ${skillTablesHtml}`;
}

/* ── Build <defs> for one radar (gradients + filters + animation) ── */
function buildRadarDefs(uid, id, color, darkColor) {
  return `
    <defs>
      <radialGradient id="rg_${uid}_${id}" cx="50%" cy="50%" r="50%">
        <stop offset="0%"   stop-color="${color}"     stop-opacity="0.5"/>
        <stop offset="100%" stop-color="${darkColor}"  stop-opacity="0.1"/>
      </radialGradient>
      <filter id="glow_${uid}_${id}" x="-40%" y="-40%" width="180%" height="180%">
        <feGaussianBlur stdDeviation="5" result="blur"/>
        <feMerge><feMergeNode in="blur"/><feMergeNode in="SourceGraphic"/></feMerge>
      </filter>
      <style>
        .rpoly_${uid}_${id} {
          animation: rIn_${uid}_${id} 1s cubic-bezier(.4,0,.2,1) both;
        }
        @keyframes rIn_${uid}_${id} {
          from { opacity:0; transform:scale(0.2); transform-box:fill-box; transform-origin:center; }
          to   { opacity:1; transform:scale(1);   transform-box:fill-box; transform-origin:center; }
        }
      </style>
    </defs>`;
}

/* ── Build one radar panel SVG group ────────────────────────────── */
function buildRadarPanel(skills, uid, id, label, color, colorLight, PW, PH, offsetX) {
  if (!skills.length) {
    return `<g transform="translate(${offsetX},0)">
      <rect width="${PW}" height="${PH - 40}" rx="12" fill="#111118" stroke="#2a2a3a" stroke-width="1"/>
      <text x="${PW / 2}" y="24" fill="${color}" font-size="12" font-family="Syne,sans-serif"
        font-weight="700" text-anchor="middle" letter-spacing="0.05em">${label}</text>
      <text x="${PW / 2}" y="${PH / 2}" fill="#3d3d55" font-size="11" text-anchor="middle">No data</text>
    </g>`;
  }

  const cx = PW / 2;
  const cy = (PH - 60) / 2 + 30; // leave room for title top + legend bottom
  const maxR = Math.min(cx, cy) - 48;
  const n = skills.length;
  const maxAmt = Math.max(...skills.map(s => s.amount));
  const angleStep = (Math.PI * 2) / n;

  const px = (i, r) => cx + r * Math.cos(i * angleStep - Math.PI / 2);
  const py = (i, r) => cy + r * Math.sin(i * angleStep - Math.PI / 2);

  let g = `<g transform="translate(${offsetX},0)">`;

  // Panel background
  g += `<rect width="${PW}" height="${PH - 40}" rx="12"
    fill="#111118" stroke="#2a2a3a" stroke-width="1"/>`;

  // Title
  g += `<text x="${cx}" y="22" fill="${color}" font-size="12"
    font-family="Syne,sans-serif" font-weight="700" text-anchor="middle"
    letter-spacing="0.06em">${label.toUpperCase()}</text>`;

  // Grid rings: 25 / 50 / 75 / 100
  [0.25, 0.5, 0.75, 1].forEach((t, ri) => {
    const pts = skills.map((_, i) =>
      `${px(i, maxR * t).toFixed(2)},${py(i, maxR * t).toFixed(2)}`
    ).join(' ');
    const isOuter = t === 1;
    g += `<polygon points="${pts}"
      fill="${isOuter ? `${color}08` : 'none'}"
      stroke="${isOuter ? color + '40' : '#252535'}"
      stroke-width="${isOuter ? 1.5 : 1}"
      stroke-dasharray="${isOuter ? 'none' : '3,3'}"/>`;

    // Ring value label on the vertical spoke (top)
    const lx = cx;
    const ly = cy - maxR * t - 3;
    g += `<text x="${lx.toFixed(1)}" y="${ly.toFixed(1)}"
      fill="#333350" font-size="8" text-anchor="middle">${Math.round(t * 100)}%</text>`;
  });

  // Axis spokes
  skills.forEach((_, i) => {
    g += `<line x1="${cx}" y1="${cy}"
      x2="${px(i, maxR).toFixed(2)}" y2="${py(i, maxR).toFixed(2)}"
      stroke="#252535" stroke-width="1.2"/>`;
  });

  // Glow shadow
  const glowPts = skills.map((s, i) => {
    const r = (s.amount / maxAmt) * maxR;
    return `${px(i, r).toFixed(2)},${py(i, r).toFixed(2)}`;
  }).join(' ');
  g += `<polygon points="${glowPts}"
    fill="${color}50" stroke="none"
    filter="url(#glow_${uid}_${id})" opacity="0.5"/>`;

  // Filled data polygon
  g += `<polygon points="${glowPts}"
    class="rpoly_${uid}_${id}"
    fill="url(#rg_${uid}_${id})"
    stroke="${color}" stroke-width="2"
    stroke-linejoin="round"/>`;

  // Dots + % badges
  skills.forEach((s, i) => {
    const r = (s.amount / maxAmt) * maxR;
    const dotX = px(i, r);
    const dotY = py(i, r);
    const pct = s.amount;

    g += `<circle cx="${dotX.toFixed(2)}" cy="${dotY.toFixed(2)}"
      r="4.5" fill="${color}" stroke="#0a0a0f" stroke-width="1.8"/>`;

    // % pill just outside the dot
    if (r > 12) {
      const bx = px(i, r + 14);
      const by = py(i, r + 14);
      g += `<rect x="${(bx - 14).toFixed(1)}" y="${(by - 7).toFixed(1)}"
        width="28" height="13" rx="6.5"
        fill="${color}28" stroke="${color}80" stroke-width="0.8"/>`;
      g += `<text x="${bx.toFixed(1)}" y="${(by + 4).toFixed(1)}"
        fill="${colorLight}" font-size="8" text-anchor="middle"
        font-family="DM Mono,monospace">${pct}</text>`;
    }
  });

  // Skill name labels — adaptive positioning
  skills.forEach((s, i) => {
    const labelR = maxR + 22;
    const lx = px(i, labelR);
    const ly = py(i, labelR);

    let anchor = 'middle';
    if (lx < cx - 8) anchor = 'end';
    if (lx > cx + 8) anchor = 'start';

    g += `<text x="${lx.toFixed(1)}" y="${(ly + 4).toFixed(1)}"
      fill="#e8e8f0" font-size="11" font-family="Syne,sans-serif" font-weight="600"
      text-anchor="${anchor}">${s.name}</text>`;
  });

  // Mini legend at bottom of panel — well below the radar
  const legendY = PH - 58;
  skills.forEach((s, i) => {
    const col = i % 3;
    const row = Math.floor(i / 3);
    const lx = 10 + col * (PW / 3);
    const ly = legendY + row * 14;
    g += `<circle cx="${lx + 4}" cy="${ly + 5}" r="3" fill="${color}" opacity="0.8"/>`;
    g += `<text x="${lx + 10}" y="${ly + 9}"
      fill="#6b6b80" font-size="8"
      font-family="DM Mono,monospace">${s.name} ${s.amount}</text>`;
  });

  g += `</g>`;
  return g;
}

/* ── RENDER: Activity Table ─────────────────────────────────────── */
function renderActivity(progresses) {
  const tbody = document.getElementById('activity-tbody');

  if (!progresses.length) {
    tbody.innerHTML = '<tr><td colspan="5" style="color:var(--muted)">No activity yet</td></tr>';
    return;
  }

  tbody.innerHTML = progresses.slice(0, 15).map(r => {
    const name = r.object?.name || r.path?.split('/').pop() || '—';
    const type = r.object?.type || '—';
    const date = new Date(r.updatedAt).toLocaleDateString('en', { month: 'short', day: 'numeric', year: '2-digit' });
    const grade = r.grade != null ? Number(r.grade).toFixed(2) : '—';
    const pass = r.grade != null && r.grade >= 1;
    const badge = r.grade != null
      ? `<span class="badge ${pass ? 'badge-pass' : 'badge-fail'}">${pass ? 'PASS' : 'FAIL'}</span>`
      : '<span style="color:var(--muted)">—</span>';

    return `
      <tr>
        <td>${name}</td>
        <td style="color:var(--muted);text-transform:capitalize">${type}</td>
        <td style="color:var(--muted)">${date}</td>
        <td style="color:var(--muted)">${grade}</td>
        <td>${badge}</td>
      </tr>`;
  }).join('');
}

/* ── RENDER: Audit Horizontal Bar Chart ─────────────────────────── */
function renderAuditBars(user) {
  const svg = document.getElementById('audit-bars-chart');
  if (!svg) return;

  const auditUp = user.totalUp || 0;
  const auditDown = user.totalDown || 0;

  if (!auditUp && !auditDown) { svg.innerHTML = noData(325, 150); return; }

  const ratio = auditDown > 0 ? (auditUp / auditDown).toFixed(2) : '∞';
  const maxVal = Math.max(auditUp, auditDown);
  const W = 640, H = 310;
  const cX = 90, cY = 50, cW = 520, cH = 160;
  const barH = 52;
  const upW = (auditUp / maxVal) * cW;
  const downW = (auditDown / maxVal) * cW;
  const upY = 95, downY = 38;

  // Grid verticals
  let grid = '';
  for (let i = 0; i <= 5; i++) {
    const x = cX + (cW / 5) * i;
    const val = (maxVal / 5) * i;
    const lbl = val >= 1_000_000 ? (val / 1_000_000).toFixed(1) + 'MB' : val >= 1000 ? (val / 1000).toFixed(0) + 'kB' : val;
    grid += `<line x1="${x}" y1="${cY}" x2="${x}" y2="${cY + cH}" stroke="#2a2a3a" stroke-width="1" stroke-dasharray="3,3"/>`;
    grid += `<text x="${x}" y="${cY + cH + 18}" fill="#6b6b80" font-size="9" text-anchor="middle">${lbl}</text>`;
  }

  // Ratio badge colour
  const ratioNum = parseFloat(ratio);
  const ratioColor = ratioNum >= 1 ? '#10b981' : '#ef4444';

  const html = `
    <defs>
      <linearGradient id="upgrad" x1="0" y1="0" x2="1" y2="0">
        <stop offset="0%" stop-color="#10b981"/>
        <stop offset="100%" stop-color="#34d399"/>
      </linearGradient>
      <linearGradient id="downgrad" x1="0" y1="0" x2="1" y2="0">
        <stop offset="0%" stop-color="#7c3aed"/>
        <stop offset="100%" stop-color="#a78bfa"/>
      </linearGradient>
    </defs>

    <!-- grid -->
    ${grid}
    <line x1="${cX}" y1="${cY}" x2="${cX}" y2="${cY + cH}" stroke="#2a2a3a" stroke-width="1"/>
    <line x1="${cX}" y1="${cY + cH}" x2="${cX + cW}" y2="${cY + cH}" stroke="#2a2a3a" stroke-width="1"/>

    <!-- Received bar (purple) -->
    <rect x="${cX}" y="${cY + downY}" width="${downW.toFixed(1)}" height="${barH}" fill="url(#downgrad)" rx="3"/>
    <!-- Done bar (green) -->
    <rect x="${cX}" y="${cY + upY}" width="${upW.toFixed(1)}" height="${barH}" fill="url(#upgrad)" rx="3"/>

    <!-- Bar value labels -->
    <text x="${(cX + downW + 6).toFixed(1)}" y="${(cY + downY + barH / 2 + 4)}" fill="#a78bfa" font-size="10">${fmtXP(auditDown)}</text>
    <text x="${(cX + upW + 6).toFixed(1)}" y="${(cY + upY + barH / 2 + 4)}" fill="#34d399" font-size="10">${fmtXP(auditUp)}</text>

    <!-- Y axis labels -->
    <text x="${cX - 6}" y="${(cY + downY + barH / 2 + 4)}" fill="#6b6b80" font-size="10" text-anchor="end">Received</text>
    <text x="${cX - 6}" y="${(cY + upY + barH / 2 + 4)}" fill="#6b6b80" font-size="10" text-anchor="end">Done</text>

    <!-- Ratio badge -->
    <rect x="${W / 2 - 38}" y="${cY + cH + 28}" width="76" height="22" rx="11" fill="${ratioColor}" opacity="0.15"/>
    <rect x="${W / 2 - 38}" y="${cY + cH + 28}" width="76" height="22" rx="11" fill="none" stroke="${ratioColor}" stroke-width="1"/>
    <text x="${W / 2}" y="${cY + cH + 43}" fill="${ratioColor}" font-size="11" text-anchor="middle" font-family="Syne,sans-serif" font-weight="700">Ratio: ${ratio}</text>

    <!-- Legend -->
    <rect x="${W / 2 - 110}" y="${H - 16}" width="10" height="10" rx="5" fill="#7c3aed"/>
    <text x="${W / 2 - 96}" y="${H - 7}" fill="#9ca3af" font-size="10">Received (${fmtXP(auditDown)})</text>
    <rect x="${W / 2 + 20}"  y="${H - 16}" width="10" height="10" rx="5" fill="#10b981"/>
    <text x="${W / 2 + 34}"  y="${H - 7}" fill="#9ca3af" font-size="10">Done (${fmtXP(auditUp)})</text>
  `;

  svg.innerHTML = html;
}

/* ── RENDER: Level Progress Donut ───────────────────────────────── */
function renderLevelDonut(level, totalXP) {
  const svg = document.getElementById('level-chart');
  if (!svg) return;

  const maxLevel = 60;
  const pct = Math.min(level / maxLevel, 1);
  const W = 400, H = 260;
  const cx = 200, cy = 130, R = 95, ri = 72;

  // Arc path helper
  function arc(pct) {
    if (pct >= 1) {
      // Full circle as two halves to avoid SVG degenerate arc
      return `M${cx},${cy - R} A${R},${R} 0 1,1 ${cx - 0.001},${cy - R} Z
              M${cx},${cy - ri} A${ri},${ri} 0 1,0 ${cx - 0.001},${cy - ri} Z`;
    }
    const angle = pct * Math.PI * 2;
    const ex = cx + R * Math.sin(angle);
    const ey = cy - R * Math.cos(angle);
    const ix = cx + ri * Math.sin(angle);
    const iy = cy - ri * Math.cos(angle);
    const lg = pct > 0.5 ? 1 : 0;
    return `M${cx},${cy - R} A${R},${R} 0 ${lg},1 ${ex},${ey} L${ix},${iy} A${ri},${ri} 0 ${lg},0 ${cx},${cy - ri} Z`;
  }

  // Background ring (full circle)
  const bgPath = `M${cx},${cy - R} A${R},${R} 0 1,1 ${cx - 0.001},${cy - R} L${cx - 0.001 * (ri / R)},${cy - ri} A${ri},${ri} 0 1,0 ${cx},${cy - ri} Z`;

  const levelColor = level >= 40 ? '#f59e0b' : level >= 20 ? '#7c3aed' : '#06b6d4';

  const html = `
    <defs>
      <linearGradient id="lvlgrad" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="${levelColor}"/>
        <stop offset="100%" stop-color="${levelColor}" stop-opacity="0.7"/>
      </linearGradient>
    </defs>

    <!-- Background ring -->
    <path d="${bgPath}" fill="#1a1a24"/>

    <!-- Progress arc -->
    <path d="${arc(pct)}" fill="url(#lvlgrad)"/>

    <!-- Center: level number -->
    <text x="${cx}" y="${cy - 8}" fill="#e8e8f0" font-size="48" font-family="Syne,sans-serif" font-weight="800" text-anchor="middle">${level}</text>
    <text x="${cx}" y="${cy + 14}" fill="#6b6b80" font-size="11" text-anchor="middle">/ ${maxLevel}</text>

    <!-- XP label below -->
    <text x="${cx}" y="${cy + 40}" fill="${levelColor}" font-size="12" text-anchor="middle" font-family="Syne,sans-serif">${fmtXP(totalXP)} total XP</text>

    <!-- % label on arc -->
    <text x="${cx}" y="${H - 8}" fill="#6b6b80" font-size="10" text-anchor="middle">${Math.round(pct * 100)}% to max level</text>
  `;

  svg.innerHTML = html;
}

/* ── HELPER: estimate level from XP if no level transaction ─────── */
function estimateLevelFromXP(xp) {
  // Rough approximation: each level ~= 5000 XP
  return Math.min(Math.floor(xp / 5000), 60);
}

/* ── UTILITY ────────────────────────────────────────────────────── */
function noData(x, y) {
  return `<text x="${x}" y="${y}" fill="#6b6b80" text-anchor="middle" font-size="12">No data available yet</text>`;
}