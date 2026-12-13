(() => {
  'use strict';

  const state = {
    user: null,
    view: 'inventory',
    sidebarOpen: false,
    alertTimer: null,
    charts: {},
    categories: [],
    inventoryFilters: { search: '', category: '', status: '' },
    batchFilters: { search: '', status: '' },
    auditFilters: { start_date: '', end_date: '', action_type: '', user_id: '', item_id: '' },
    auditUsers: [],
    auditItems: [],
    auditTotal: 0,
    auditLimit: 50,
    auditOffset: 0,
  };

  const $ = (selector) => document.querySelector(selector);
  const viewContainer = $('#view-container');
  const loginView = $('#login-view');
  const appView = $('#app-view');
  const sidebar = $('#sidebar');
  const backdrop = $('#sidebar-backdrop');

  const esc = (value) => String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');

  const fmtDate = (value) => {
    if (!value) return '—';
    const date = new Date(`${String(value).slice(0, 10)}T00:00:00.000Z`);
    if (Number.isNaN(date.getTime())) return String(value);
    return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
  };

  const fmtDateTime = (value) => {
    if (!value) return '—';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return String(value);
    return date.toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  };

  const todayISO = () => new Date().toISOString().slice(0, 10);

  const refreshIcons = () => {
    if (window.lucide && typeof window.lucide.createIcons === 'function') {
      window.lucide.createIcons();
    }
  };

  const toast = (message, type = 'success') => {
    const root = $('#toast-root');
    const el = document.createElement('div');
    const styles = {
      success: 'border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-900/60 dark:bg-emerald-950/80 dark:text-emerald-100',
      error: 'border-red-200 bg-red-50 text-red-900 dark:border-red-900/60 dark:bg-red-950/80 dark:text-red-100',
      info: 'border-indigo-200 bg-indigo-50 text-indigo-900 dark:border-indigo-900/60 dark:bg-indigo-950/80 dark:text-indigo-100',
    };
    el.className = `toast glass rounded-2xl border px-4 py-3 text-sm font-semibold shadow-glass ${styles[type] || styles.info}`;
    el.innerHTML = `<div class="flex items-start gap-3"><i data-lucide="${type === 'error' ? 'alert-circle' : type === 'info' ? 'info' : 'check-circle-2'}" class="mt-0.5 h-4 w-4 shrink-0"></i><span>${esc(message)}</span></div>`;
    root.appendChild(el);
    refreshIcons();
    setTimeout(() => el.remove(), 4200);
  };

  async function api(path, { method = 'GET', body } = {}) {
    const options = {
      method,
      credentials: 'same-origin',
      headers: {},
    };
    if (body !== undefined) {
      options.headers['Content-Type'] = 'application/json';
      options.body = JSON.stringify(body);
    }
    const response = await fetch(path, options);
    let data = null;
    try { data = await response.json(); } catch (_) { /* binary or empty */ }
    if (!response.ok) {
      const error = new Error(data?.error || `Request failed (${response.status})`);
      error.status = response.status;
      error.details = data?.details;
      throw error;
    }
    return data;
  }

  async function downloadPdf(path) {
    const response = await fetch(path, { credentials: 'same-origin' });
    if (!response.ok) {
      let message = `PDF export failed (${response.status})`;
      try {
        const data = await response.json();
        message = data.error || message;
      } catch (_) {}
      throw new Error(message);
    }
    const blob = await response.blob();
    const disposition = response.headers.get('content-disposition') || '';
    const match = disposition.match(/filename="?([^";]+)"?/);
    const filename = match ? match[1] : 'medpulse-audit-report.pdf';
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }

  const can = (...roles) => state.user && roles.includes(state.user.role);
  const isAdmin = () => can('admin');
  const canOperate = () => can('admin', 'staff');

  const badges = {
    stock: (status) => {
      const map = {
        healthy: ['badge-healthy', 'Healthy'],
        warning: ['badge-warning', 'Warning'],
        critical: ['badge-critical', 'Critical'],
      };
      const [cls, label] = map[status] || map.healthy;
      return `<span class="badge ${cls}"><i data-lucide="${status === 'healthy' ? 'shield-check' : status === 'warning' ? 'clock-3' : 'alert-octagon'}" class="h-3 w-3"></i>${label}</span>`;
    },
    batch: (status, days) => {
      if (status === 'expired') return `<span class="badge badge-critical"><i data-lucide="alert-octagon" class="h-3 w-3"></i>Expired</span>`;
      if (status === 'expiring') return `<span class="badge badge-warning"><i data-lucide="clock-3" class="h-3 w-3"></i>${days === 0 ? 'Expires today' : `${days}d left`}</span>`;
      return `<span class="badge badge-healthy"><i data-lucide="shield-check" class="h-3 w-3"></i>Active</span>`;
    },
    action: (action) => {
      const map = {
        INTAKE: 'badge-info',
        CHECKOUT: 'badge-neutral',
        EXPIRED_DISPOSAL: 'badge-critical',
        ADJUSTMENT: 'badge-warning',
      };
      return `<span class="badge ${map[action] || 'badge-neutral'}">${esc(action)}</span>`;
    },
    role: (role) => {
      const map = { admin: 'badge-info', staff: 'badge-warning', viewer: 'badge-neutral' };
      return `<span class="badge ${map[role] || 'badge-neutral'}">${esc(role)}</span>`;
    },
  };

  const navItems = () => {
    const all = [
      { id: 'dashboard', label: 'Dashboard', icon: 'layout-dashboard', roles: ['admin', 'staff'] },
      { id: 'inventory', label: 'Inventory', icon: 'boxes', roles: ['admin', 'staff', 'viewer'] },
      { id: 'operations', label: 'Intake & Checkout', icon: 'package-plus', roles: ['admin', 'staff'] },
      { id: 'batches', label: 'Batches', icon: 'layers', roles: ['admin', 'staff'] },
      { id: 'alerts', label: 'Alerts Center', icon: 'siren', roles: ['admin', 'staff'] },
      { id: 'audit', label: 'Audit Logs', icon: 'scroll-text', roles: ['admin', 'staff'] },
      { id: 'users', label: 'Users & Roles', icon: 'users-round', roles: ['admin'] },
      { id: 'kits', label: 'First-Aid Kits', icon: 'map-pin', roles: ['admin', 'staff', 'viewer'] },
    ];
    return all.filter((item) => state.user && item.roles.includes(state.user.role));
  };

  const pageTitles = {
    dashboard: 'Clinic Dashboard',
    inventory: 'Medical Inventory',
    operations: 'Stock Intake & Checkout',
    batches: 'Batch Traceability',
    alerts: 'Alerts Center',
    audit: 'Audit Logs',
    users: 'Users & Roles',
    kits: 'Campus First-Aid Kits',
  };

  function renderLogin() {
    loginView.classList.remove('hidden');
    appView.classList.add('hidden');
    loginView.innerHTML = `
      <div class="relative flex min-h-screen items-center justify-center overflow-hidden px-4 py-10">
        <div class="absolute -left-24 top-[-120px] h-96 w-96 rounded-full bg-indigo-200/50 blur-3xl dark:bg-indigo-900/30"></div>
        <div class="absolute -right-24 bottom-[-120px] h-96 w-96 rounded-full bg-emerald-200/50 blur-3xl dark:bg-emerald-900/30"></div>
        <div class="glass relative w-full max-w-5xl overflow-hidden rounded-[2rem] shadow-glass">
          <div class="grid lg:grid-cols-[1.05fr_0.95fr]">
            <div class="hidden bg-gradient-to-br from-indigo-600 via-indigo-500 to-emerald-500 p-10 text-white lg:block">
              <div class="flex h-full flex-col justify-between">
                <div>
                  <div class="inline-flex items-center gap-2 rounded-full bg-white/15 px-4 py-2 text-xs font-bold uppercase tracking-[0.2em] backdrop-blur">
                    <i data-lucide="heart-pulse" class="h-4 w-4"></i> Campus Health OS
                  </div>
                  <h1 class="font-display mt-8 text-5xl font-extrabold leading-tight">MediPulse<br/>Campus</h1>
                  <p class="mt-4 max-w-sm text-indigo-50">Smart first-aid and medical inventory for student health, with FEFO checkout, live alerts, and audit-ready reporting.</p>
                </div>
                <div class="grid grid-cols-3 gap-3 text-center">
                  <div class="rounded-2xl bg-white/12 p-4 backdrop-blur"><p class="text-2xl font-extrabold">FEFO</p><p class="text-xs text-indigo-100">Batch rotation</p></div>
                  <div class="rounded-2xl bg-white/12 p-4 backdrop-blur"><p class="text-2xl font-extrabold">RBAC</p><p class="text-xs text-indigo-100">Role security</p></div>
                  <div class="rounded-2xl bg-white/12 p-4 backdrop-blur"><p class="text-2xl font-extrabold">PDF</p><p class="text-xs text-indigo-100">Audit exports</p></div>
                </div>
              </div>
            </div>
            <div class="p-7 sm:p-10">
              <div class="mb-8 flex items-center gap-3 lg:hidden">
                <div class="flex h-11 w-11 items-center justify-center rounded-2xl bg-indigo-600 text-white"><i data-lucide="heart-pulse" class="h-5 w-5"></i></div>
                <div><h2 class="font-display text-xl font-extrabold">MediPulse Campus</h2><p class="text-xs text-slate-500">Smart campus clinic portal</p></div>
              </div>
              <h2 class="font-display text-2xl font-extrabold">Welcome back</h2>
              <p class="mt-1 text-sm text-slate-500">Sign in to access clinic operations and inventory intelligence.</p>
              <form id="login-form" data-form="login" class="mt-7 space-y-4">
                <div>
                  <label class="mb-1.5 block text-xs font-bold uppercase tracking-wide text-slate-500">Email</label>
                  <input class="field" type="email" name="email" required placeholder="you@medpulse.edu" autocomplete="username" />
                </div>
                <div>
                  <label class="mb-1.5 block text-xs font-bold uppercase tracking-wide text-slate-500">Password</label>
                  <input class="field" type="password" name="password" required placeholder="••••••••" autocomplete="current-password" />
                </div>
                <button class="btn btn-primary w-full" type="submit"><i data-lucide="log-in" class="h-4 w-4"></i>Sign in</button>
              </form>
              <div class="my-6 flex items-center gap-3 text-xs font-bold uppercase tracking-wide text-slate-400"><span class="h-px flex-1 bg-slate-200 dark:bg-slate-800"></span>Demo access<span class="h-px flex-1 bg-slate-200 dark:bg-slate-800"></span></div>
              <div class="grid gap-2">
                <button type="button" data-action="demo-login" data-email="admin@medpulse.edu" data-password="Admin@123" class="btn btn-ghost justify-between"><span class="flex items-center gap-2"><i data-lucide="shield-check" class="h-4 w-4 text-indigo-500"></i>Admin — Clinic Director</span><span class="font-mono text-xs text-slate-400">Admin@123</span></button>
                <button type="button" data-action="demo-login" data-email="staff@medpulse.edu" data-password="Staff@123" class="btn btn-ghost justify-between"><span class="flex items-center gap-2"><i data-lucide="stethoscope" class="h-4 w-4 text-emerald-500"></i>Staff — Campus Nurse</span><span class="font-mono text-xs text-slate-400">Staff@123</span></button>
                <button type="button" data-action="demo-login" data-email="viewer@medpulse.edu" data-password="View@123" class="btn btn-ghost justify-between"><span class="flex items-center gap-2"><i data-lucide="eye" class="h-4 w-4 text-amber-500"></i>Viewer — Student Auditor</span><span class="font-mono text-xs text-slate-400">View@123</span></button>
              </div>
            </div>
          </div>
        </div>
      </div>`;
    refreshIcons();
  }

  function renderShell() {
    sidebar.innerHTML = `
      <div class="flex h-20 items-center gap-3 border-b border-slate-200 px-5 dark:border-slate-800">
        <div class="flex h-11 w-11 items-center justify-center rounded-2xl bg-gradient-to-br from-indigo-600 to-emerald-500 text-white shadow-glass"><i data-lucide="heart-pulse" class="h-5 w-5"></i></div>
        <div>
          <p class="font-display text-lg font-extrabold leading-none">MediPulse</p>
          <p class="text-xs font-semibold uppercase tracking-[0.18em] text-slate-400">Campus Clinic</p>
        </div>
      </div>
      <nav class="flex-1 space-y-1 overflow-y-auto px-3 py-5" id="sidebar-nav"></nav>
      <div class="border-t border-slate-200 p-4 dark:border-slate-800">
        <div class="glass rounded-2xl p-3">
          <div class="flex items-center gap-3">
            <div class="flex h-10 w-10 items-center justify-center rounded-full bg-indigo-100 font-display text-sm font-extrabold text-indigo-700 dark:bg-indigo-950 dark:text-indigo-200">${esc(initials(state.user?.name))}</div>
            <div class="min-w-0">
              <p class="truncate text-sm font-bold">${esc(state.user?.name)}</p>
              <p class="truncate text-xs text-slate-500">${esc(state.user?.email)}</p>
            </div>
          </div>
          <button type="button" data-action="logout" class="btn btn-ghost mt-3 w-full justify-center text-sm"><i data-lucide="log-out" class="h-4 w-4"></i>Sign out</button>
        </div>
      </div>`;

    $('#topbar').innerHTML = `
      <div class="flex h-16 items-center gap-3 px-4 sm:px-6">
        <button type="button" data-action="toggle-sidebar" class="btn btn-ghost h-10 w-10 rounded-xl lg:hidden"><i data-lucide="menu" class="h-5 w-5"></i></button>
        <div class="min-w-0">
          <p class="text-xs font-bold uppercase tracking-[0.18em] text-slate-400">MediPulse Campus</p>
          <h1 id="page-title" class="font-display truncate text-lg font-extrabold sm:text-xl">${esc(pageTitles[state.view] || 'Dashboard')}</h1>
        </div>
        <div class="ml-auto flex items-center gap-2">
          ${canOperate() ? `<button type="button" data-action="goto-alerts" class="relative btn btn-ghost h-10 w-10 rounded-xl" title="Alerts"><i data-lucide="bell" class="h-5 w-5"></i><span id="alert-badge" class="absolute -right-1 -top-1 hidden h-5 min-w-5 items-center justify-center rounded-full bg-coral px-1 text-[10px] font-extrabold text-white">0</span></button>` : ''}
          <button type="button" data-action="toggle-theme" class="btn btn-ghost h-10 w-10 rounded-xl" title="Toggle theme"><i data-lucide="sun-medium" class="h-5 w-5 dark:hidden"></i><i data-lucide="moon" class="hidden h-5 w-5 dark:block"></i></button>
        </div>
      </div>`;

    renderNav();
    refreshIcons();
  }

  const initials = (name = '') => name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]?.toUpperCase()).join('') || 'MP';

  function renderNav() {
    const nav = $('#sidebar-nav');
    if (!nav) return;
    nav.innerHTML = navItems().map((item) => `
      <a href="#${item.id}" data-nav="${item.id}" class="sidebar-link flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold text-slate-600 dark:text-slate-300">
        <i data-lucide="${item.icon}" class="h-5 w-5"></i>
        <span>${esc(item.label)}</span>
      </a>`).join('');
    updateNavActive();
    refreshIcons();
  }

  function updateNavActive() {
    document.querySelectorAll('[data-nav]').forEach((link) => {
      link.classList.toggle('active', link.dataset.nav === state.view);
    });
    const title = $('#page-title');
    if (title) title.textContent = pageTitles[state.view] || 'MediPulse Campus';
  }

  function setSidebar(open) {
    state.sidebarOpen = open;
    sidebar.classList.toggle('-translate-x-full', !open);
    backdrop.classList.toggle('hidden', !open);
  }

  async function login(email, password) {
    const data = await api('/api/auth/login', { method: 'POST', body: { email, password } });
    state.user = data.user;
    localStorage.setItem('medpulse-user-cache', JSON.stringify(state.user));
    showApp();
    toast(`Welcome back, ${state.user.name}`, 'success');
  }

  async function logout() {
    try { await api('/api/auth/logout', { method: 'POST' }); } catch (_) {}
    state.user = null;
    localStorage.removeItem('medpulse-user-cache');
    if (state.alertTimer) clearInterval(state.alertTimer);
    setSidebar(false);
    renderLogin();
  }

  function showApp() {
    loginView.classList.add('hidden');
    appView.classList.remove('hidden');
    renderShell();
    const allowed = navItems().map((item) => item.id);
    const hashView = (window.location.hash || '').replace('#', '');
    const initial = allowed.includes(hashView) ? hashView : (allowed.includes('dashboard') ? 'dashboard' : 'inventory');
    if (window.location.hash !== `#${initial}`) window.location.hash = initial;
    showView(initial);
    refreshAlertBadge();
    if (state.alertTimer) clearInterval(state.alertTimer);
    if (canOperate()) state.alertTimer = setInterval(refreshAlertBadge, 60000);
  }

  async function refreshAlertBadge() {
    if (!canOperate()) return;
    try {
      const data = await api('/api/alerts/count');
      const badge = $('#alert-badge');
      if (!badge) return;
      badge.textContent = data.count;
      badge.classList.toggle('hidden', !data.count);
      badge.classList.toggle('flex', Boolean(data.count));
    } catch (_) {}
  }

  async function showView(view) {
    if (!state.user) return renderLogin();
    const allowed = navItems().map((item) => item.id);
    if (!allowed.includes(view)) view = allowed.includes('dashboard') ? 'dashboard' : 'inventory';
    state.view = view;
    updateNavActive();
    setSidebar(false);
    destroyCharts();
    viewContainer.innerHTML = `<div class="flex min-h-[50vh] items-center justify-center"><div class="h-10 w-10 animate-spin rounded-full border-4 border-indigo-200 border-t-indigo-600"></div></div>`;
    try {
      await renderers[view]();
      refreshIcons();
    } catch (error) {
      if (error.status === 401) return showLoginAfterExpired();
      viewContainer.innerHTML = `
        <div class="glass mx-auto mt-16 max-w-lg rounded-3xl p-8 text-center">
          <div class="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-red-100 text-red-600 dark:bg-red-950"><i data-lucide="alert-triangle" class="h-6 w-6"></i></div>
          <h2 class="font-display text-xl font-extrabold">Could not load this view</h2>
          <p class="mt-2 text-sm text-slate-500">${esc(error.message)}</p>
          <button type="button" data-action="refresh-view" class="btn btn-primary mt-5"><i data-lucide="refresh-cw" class="h-4 w-4"></i>Try again</button>
        </div>`;
      refreshIcons();
    }
  }

  function showLoginAfterExpired() {
    state.user = null;
    localStorage.removeItem('medpulse-user-cache');
    if (state.alertTimer) clearInterval(state.alertTimer);
    renderLogin();
    toast('Session expired. Please sign in again.', 'info');
  }

  function destroyCharts() {
    Object.values(state.charts).forEach((chart) => chart?.destroy?.());
    state.charts = {};
  }

  const loadingBlock = (label = 'Loading') => `
    <div class="flex min-h-[40vh] items-center justify-center">
      <div class="text-center">
        <div class="mx-auto h-10 w-10 animate-spin rounded-full border-4 border-indigo-200 border-t-indigo-600"></div>
        <p class="mt-3 text-sm font-semibold text-slate-500">${esc(label)}</p>
      </div>
    </div>`;

  const emptyState = (icon, title, message) => `
    <div class="glass rounded-3xl p-10 text-center">
      <div class="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-indigo-50 text-indigo-500 dark:bg-indigo-950"><i data-lucide="${icon}" class="h-7 w-7"></i></div>
      <h3 class="font-display text-lg font-extrabold">${esc(title)}</h3>
      <p class="mt-1 text-sm text-slate-500">${esc(message)}</p>
    </div>`;

  async function renderDashboard() {
    viewContainer.innerHTML = loadingBlock('Loading clinic analytics');
    const data = await api('/api/dashboard');
    const t = data.totals;
    const alertsTotal = data.alerts_summary.total;
    const stats = [
      ['Active units', t.active_units, 'package-check', 'text-emerald-500 bg-emerald-50 dark:bg-emerald-950'],
      ['Tracked items', t.items, 'boxes', 'text-indigo-500 bg-indigo-50 dark:bg-indigo-950'],
      ['Low stock', t.low_stock, 'trending-down', 'text-amber-500 bg-amber-50 dark:bg-amber-950'],
      ['Expiring ≤30d', t.expiring_soon, 'clock-3', 'text-amber-500 bg-amber-50 dark:bg-amber-950'],
      ['Expired stock', t.expired, 'alert-octagon', 'text-red-500 bg-red-50 dark:bg-red-950'],
      ['Movements / 7d', data.activity_last_7_days.reduce((sum, row) => sum + row.count, 0), 'activity', 'text-indigo-500 bg-indigo-50 dark:bg-indigo-950'],
    ];

    viewContainer.innerHTML = `
      <div class="space-y-6">
        ${alertsTotal ? `
          <div class="glass flex flex-col gap-4 rounded-3xl border-l-4 ${data.alerts_summary.expired ? 'border-l-red-500' : 'border-l-amber-400'} p-5 sm:flex-row sm:items-center">
            <div class="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl ${data.alerts_summary.expired ? 'bg-red-100 text-red-600 dark:bg-red-950' : 'bg-amber-100 text-amber-600 dark:bg-amber-950'}"><i data-lucide="siren" class="h-6 w-6 alert-pulse"></i></div>
            <div class="flex-1">
              <h2 class="font-display text-lg font-extrabold">Alerts Center: ${data.alerts_summary.expired} expired • ${data.alerts_summary.expiring_soon} expiring • ${data.alerts_summary.low_stock} low stock</h2>
              <p class="text-sm text-slate-500">Review batch expiry and reorder thresholds before they affect patient care.</p>
            </div>
            <button type="button" data-action="goto-alerts" class="btn btn-primary">Open alerts<i data-lucide="arrow-right" class="h-4 w-4"></i></button>
          </div>` : `
          <div class="glass flex items-center gap-3 rounded-3xl border-l-4 border-l-emerald-500 p-5">
            <div class="flex h-11 w-11 items-center justify-center rounded-2xl bg-emerald-100 text-emerald-600 dark:bg-emerald-950"><i data-lucide="shield-check" class="h-5 w-5"></i></div>
            <div><h2 class="font-display font-extrabold">Inventory is stable</h2><p class="text-sm text-slate-500">No expired, expiring, or low-stock alerts right now.</p></div>
          </div>`}
        <section class="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          ${stats.map(([label, value, icon, color]) => `
            <article class="glass card-hover rounded-3xl p-5">
              <div class="flex items-start justify-between gap-3">
                <div><p class="text-xs font-bold uppercase tracking-wide text-slate-400">${esc(label)}</p><p class="font-display mt-2 text-3xl font-extrabold">${esc(value)}</p></div>
                <div class="flex h-11 w-11 items-center justify-center rounded-2xl ${color}"><i data-lucide="${icon}" class="h-5 w-5"></i></div>
              </div>
            </article>`).join('')}
        </section>
        <section class="grid gap-5 xl:grid-cols-[0.9fr_1.1fr]">
          <article class="glass rounded-3xl p-5">
            <div class="mb-4 flex items-center justify-between"><div><h2 class="font-display text-lg font-extrabold">Stock by category</h2><p class="text-xs text-slate-500">Active non-expired units</p></div><i data-lucide="chart-pie" class="h-5 w-5 text-slate-400"></i></div>
            <div class="relative h-72"><canvas id="category-chart"></canvas></div>
          </article>
          <article class="glass rounded-3xl p-5">
            <div class="mb-4 flex items-center justify-between"><div><h2 class="font-display text-lg font-extrabold">Activity — last 7 days</h2><p class="text-xs text-slate-500">Audit movements by action type</p></div><i data-lucide="chart-column" class="h-5 w-5 text-slate-400"></i></div>
            <div class="relative h-72"><canvas id="activity-chart"></canvas></div>
          </article>
        </section>
        <section class="glass rounded-3xl p-5">
          <div class="mb-4 flex items-center justify-between"><div><h2 class="font-display text-lg font-extrabold">Recent movements</h2><p class="text-xs text-slate-500">Latest intake, checkout, disposal, and adjustment events</p></div><a href="#audit" class="btn btn-ghost text-sm">View all<i data-lucide="arrow-right" class="h-4 w-4"></i></a></div>
          ${data.recent_logs.length ? `
            <div class="table-wrap"><table class="table-base"><thead><tr><th>Time</th><th>Staff</th><th>Action</th><th>Item</th><th class="text-right">Qty</th></tr></thead><tbody>
              ${data.recent_logs.map((log) => `
                <tr>
                  <td class="font-mono text-xs">${esc(fmtDateTime(log.timestamp))}</td>
                  <td class="font-semibold">${esc(log.user_name || 'System')}</td>
                  <td>${badges.action(log.action_type)}</td>
                  <td><p class="font-semibold">${esc(log.item_name)}</p><p class="font-mono text-xs text-slate-400">${esc(log.sku)}</p></td>
                  <td class="text-right font-mono font-bold ${log.quantity_changed < 0 ? 'text-red-500' : 'text-emerald-600'}">${log.quantity_changed > 0 ? '+' : ''}${esc(log.quantity_changed)}</td>
                </tr>`).join('')}
            </tbody></table></div>` : emptyState('scroll-text', 'No movements yet', 'Intake and checkout activity will appear here.')}
        </section>
      </div>`;

    createCharts(data);
  }

  function createCharts(data) {
    if (!window.Chart) return;
    const categoryCanvas = $('#category-chart');
    const activityCanvas = $('#activity-chart');
    if (categoryCanvas) {
      state.charts.category = new Chart(categoryCanvas, {
        type: 'doughnut',
        data: {
          labels: data.category_distribution.map((row) => row.category),
          datasets: [{ data: data.category_distribution.map((row) => row.units), backgroundColor: ['#6366f1', '#10b981', '#F59E0B', '#EF4444', '#38BDF8', '#A78BFA'], borderWidth: 0 }],
        },
        options: { cutout: '68%', plugins: { legend: { position: 'bottom', labels: { font: { family: 'Inter' }, boxWidth: 12 } } } },
      });
    }
    if (activityCanvas) {
      const actions = ['INTAKE', 'CHECKOUT', 'EXPIRED_DISPOSAL', 'ADJUSTMENT'];
      state.charts.activity = new Chart(activityCanvas, {
        type: 'bar',
        data: {
          labels: actions,
          datasets: [{
            label: 'Movements',
            data: actions.map((action) => data.activity_last_7_days.find((row) => row.action_type === action)?.count || 0),
            backgroundColor: ['#6366F1', '#10B981', '#EF4444', '#F59E0B'],
            borderRadius: 10,
            maxBarThickness: 46,
          }],
        },
        options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false } }, scales: { y: { beginAtZero: true, ticks: { precision: 0 } } } },
      });
    }
  }

  async function renderInventory() {
    viewContainer.innerHTML = loadingBlock('Loading inventory');
    const [categoriesData] = await Promise.all([api('/api/inventory/categories')]);
    state.categories = categoriesData.categories || [];
    await loadInventoryRows();
  }

  async function loadInventoryRows() {
    const params = new URLSearchParams();
    if (state.inventoryFilters.search) params.set('search', state.inventoryFilters.search);
    if (state.inventoryFilters.category) params.set('category', state.inventoryFilters.category);
    if (state.inventoryFilters.status) params.set('status', state.inventoryFilters.status);
    const data = await api(`/api/inventory/items?${params.toString()}`);
    const tbody = $('#inventory-tbody');
    if (!tbody) return;
    tbody.innerHTML = data.items.length ? data.items.map((item) => `
      <tr class="cursor-pointer" data-action="item-detail" data-id="${item.id}">
        <td>
          <p class="font-bold">${esc(item.name)}</p>
          <p class="font-mono text-xs text-slate-400">${esc(item.sku)}</p>
        </td>
        <td><span class="badge badge-info">${esc(item.category)}</span></td>
        <td class="text-slate-500">${esc(item.location || '—')}</td>
        <td>
          <p class="font-mono font-bold">${item.active_quantity} <span class="text-slate-400">/ ${item.min_threshold} min</span></p>
          <p class="text-xs text-slate-400">${item.unit} • ${item.batch_count} batches</p>
        </td>
        <td>${badges.stock(item.stock_status)}</td>
        <td class="font-mono text-xs">${item.nearest_expiry ? esc(fmtDate(item.nearest_expiry)) : '—'}</td>
        <td class="text-right">
          <div class="flex justify-end gap-2">
            ${isAdmin() ? `<button type="button" data-action="edit-item" data-item='${esc(JSON.stringify(item))}' class="btn btn-ghost h-8 px-3 text-xs" onclick="event.stopPropagation()"><i data-lucide="pencil" class="h-3.5 w-3.5"></i>Edit</button>` : ''}
            ${isAdmin() ? `<button type="button" data-action="delete-item" data-id="${item.id}" class="btn btn-ghost h-8 px-3 text-xs text-red-600" onclick="event.stopPropagation()"><i data-lucide="trash-2" class="h-3.5 w-3.5"></i></button>` : ''}
          </div>
        </td>
      </tr>`).join('') : `<tr><td colspan="7" class="py-10 text-center text-slate-500">No inventory items match these filters.</td></tr>`;
    refreshIcons();
  }

  async function renderInventoryView() {
    if (!state.categories.length) {
      const categoriesData = await api('/api/inventory/categories');
      state.categories = categoriesData.categories || [];
    }
    viewContainer.innerHTML = `
      <div class="space-y-5">
        <section class="glass rounded-3xl p-4">
          <div class="grid gap-3 lg:grid-cols-[1fr_220px_220px_auto]">
            <div class="relative">
              <i data-lucide="search" class="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"></i>
              <input id="inventory-search" class="field pl-9" placeholder="Search name, SKU, location…" value="${esc(state.inventoryFilters.search)}" />
            </div>
            <select id="inventory-category" class="field">
              <option value="">All categories</option>
              ${state.categories.map((category) => `<option value="${esc(category)}" ${state.inventoryFilters.category === category ? 'selected' : ''}>${esc(category)}</option>`).join('')}
            </select>
            <select id="inventory-status" class="field">
              <option value="">All statuses</option>
              <option value="healthy" ${state.inventoryFilters.status === 'healthy' ? 'selected' : ''}>Healthy</option>
              <option value="warning" ${state.inventoryFilters.status === 'warning' ? 'selected' : ''}>Warning</option>
              <option value="critical" ${state.inventoryFilters.status === 'critical' ? 'selected' : ''}>Critical</option>
            </select>
            <button type="button" data-action="refresh-inventory" class="btn btn-ghost"><i data-lucide="refresh-cw" class="h-4 w-4"></i>Reset</button>
          </div>
        </section>
        <section class="glass overflow-hidden rounded-3xl">
          <div class="flex flex-col gap-3 border-b border-slate-200 p-5 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800">
            <div><h2 class="font-display text-lg font-extrabold">Live stock availability</h2><p class="text-xs text-slate-500">Click a row for batch-level detail. Stock excludes expired batches.</p></div>
            ${isAdmin() ? `<button type="button" data-action="new-item" class="btn btn-primary"><i data-lucide="plus" class="h-4 w-4"></i>New item</button>` : ''}
          </div>
          <div class="table-wrap">
            <table class="table-base">
              <thead><tr><th>Item</th><th>Category</th><th>Location</th><th>Stock</th><th>Status</th><th>Nearest expiry</th><th class="text-right">Actions</th></tr></thead>
              <tbody id="inventory-tbody"><tr><td colspan="7" class="py-10 text-center text-slate-500">Loading…</td></tr></tbody>
            </table>
          </div>
        </section>
      </div>`;
    bindInventoryFilters();
    await loadInventoryRows();
  }

  function bindInventoryFilters() {
    const search = $('#inventory-search');
    const category = $('#inventory-category');
    const status = $('#inventory-status');
    let timer = null;
    const apply = async () => {
      state.inventoryFilters = {
        search: search?.value.trim() || '',
        category: category?.value || '',
        status: status?.value || '',
      };
      await loadInventoryRows();
    };
    search?.addEventListener('input', () => {
      clearTimeout(timer);
      timer = setTimeout(apply, 250);
    });
    category?.addEventListener('change', apply);
    status?.addEventListener('change', apply);
  }

  async function openItemDetail(id) {
    const data = await api(`/api/inventory/items/${id}`);
    const item = data.item;
    openModal(`
      <div class="space-y-5">
        <div class="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <p class="font-mono text-xs text-slate-400">${esc(item.sku)}</p>
            <h3 class="font-display text-2xl font-extrabold">${esc(item.name)}</h3>
            <p class="mt-1 text-sm text-slate-500">${esc(item.description || 'No description provided.')}</p>
          </div>
          ${badges.stock(item.stock_status)}
        </div>
        <div class="grid gap-3 sm:grid-cols-4">
          ${[['Category', item.category], ['Unit', item.unit], ['Location', item.location || '—'], ['Min threshold', item.min_threshold]].map(([label, value]) => `
            <div class="glass rounded-2xl p-3"><p class="text-[10px] font-bold uppercase tracking-wide text-slate-400">${esc(label)}</p><p class="mt-1 font-bold">${esc(value)}</p></div>`).join('')}
        </div>
        <div>
          <div class="mb-3 flex items-center justify-between"><h4 class="font-display font-extrabold">Batches</h4><span class="font-mono text-xs text-slate-400">${item.active_quantity} active / ${item.expired_quantity} expired</span></div>
          <div class="table-wrap rounded-2xl border border-slate-200 dark:border-slate-800">
            <table class="table-base"><thead><tr><th>Batch</th><th>Qty</th><th>Expiry</th><th>Supplier</th><th>Status</th><th></th></tr></thead><tbody>
              ${data.batches.length ? data.batches.map((batch) => `
                <tr>
                  <td class="font-mono font-bold">${esc(batch.batch_number)}</td>
                  <td class="font-mono">${batch.quantity}</td>
                  <td class="font-mono text-xs">${esc(fmtDate(batch.expiry_date))}</td>
                  <td>${esc(batch.supplier)}</td>
                  <td>${badges.batch(batch.batch_status, batch.days_to_expiry)}</td>
                  <td class="text-right">
                    <div class="flex justify-end gap-2">
                      ${canOperate() && batch.batch_status === 'expired' && batch.quantity > 0 ? `<button type="button" data-action="dispose-batch" data-id="${batch.id}" class="btn btn-danger h-8 px-3 text-xs">Dispose</button>` : ''}
                      ${isAdmin() ? `<button type="button" data-action="adjust-batch" data-batch='${esc(JSON.stringify(batch))}' class="btn btn-ghost h-8 px-3 text-xs">Adjust</button>` : ''}
                    </div>
                  </td>
                </tr>`).join('') : `<tr><td colspan="6" class="py-8 text-center text-slate-500">No batches yet.</td></tr>`}
            </tbody></table>
          </div>
        </div>
      </div>`, 'Item detail', `
        <button type="button" class="btn btn-ghost" data-action="modal-close">Close</button>
        ${canOperate() ? `<button type="button" class="btn btn-primary" data-action="goto-operations"><i data-lucide="package-plus" class="h-4 w-4"></i>Log movement</button>` : ''}
      `);
  }

  async function renderOperations() {
    viewContainer.innerHTML = loadingBlock('Loading inventory items');
    const data = await api('/api/inventory/items');
    const items = data.items.filter((item) => item.is_active);
    viewContainer.innerHTML = `
      <div class="grid gap-6 xl:grid-cols-2">
        <section class="glass rounded-3xl p-6">
          <div class="mb-5 flex items-center gap-3"><div class="flex h-11 w-11 items-center justify-center rounded-2xl bg-emerald-100 text-emerald-600 dark:bg-emerald-950"><i data-lucide="package-plus" class="h-5 w-5"></i></div><div><h2 class="font-display text-xl font-extrabold">Stock intake</h2><p class="text-xs text-slate-500">Receive a new supplier batch into FEFO rotation.</p></div></div>
          <form data-form="intake-form" class="grid gap-4 sm:grid-cols-2">
            <label class="block sm:col-span-2"><span class="mb-1.5 block text-xs font-bold uppercase tracking-wide text-slate-500">Item</span><select name="item_id" class="field" required>${items.map((item) => `<option value="${item.id}">${esc(item.name)} (${esc(item.sku)})</option>`).join('')}</select></label>
            <label class="block"><span class="mb-1.5 block text-xs font-bold uppercase tracking-wide text-slate-500">Batch number</span><input name="batch_number" class="field font-mono" required placeholder="LOT-2026-001" /></label>
            <label class="block"><span class="mb-1.5 block text-xs font-bold uppercase tracking-wide text-slate-500">Quantity</span><input name="quantity" type="number" min="1" step="1" class="field font-mono" required /></label>
            <label class="block"><span class="mb-1.5 block text-xs font-bold uppercase tracking-wide text-slate-500">Expiry date</span><input name="expiry_date" type="date" class="field font-mono" required min="${todayISO()}" /></label>
            <label class="block"><span class="mb-1.5 block text-xs font-bold uppercase tracking-wide text-slate-500">Supplier</span><input name="supplier" class="field" required placeholder="Supplier name" /></label>
            <label class="block sm:col-span-2"><span class="mb-1.5 block text-xs font-bold uppercase tracking-wide text-slate-500">Notes</span><textarea name="notes" class="field" rows="3" placeholder="Delivery reference, condition on arrival…"></textarea></label>
            <div class="sm:col-span-2"><button class="btn btn-success w-full" type="submit"><i data-lucide="package-plus" class="h-4 w-4"></i>Record intake</button></div>
          </form>
        </section>
        <section class="glass rounded-3xl p-6">
          <div class="mb-5 flex items-center gap-3"><div class="flex h-11 w-11 items-center justify-center rounded-2xl bg-indigo-100 text-indigo-600 dark:bg-indigo-950"><i data-lucide="hand-coins" class="h-5 w-5"></i></div><div><h2 class="font-display text-xl font-extrabold">Student / patient checkout</h2><p class="text-xs text-slate-500">Dispense stock using first-expired-first-out batch rotation.</p></div></div>
          <form data-form="checkout-form" class="grid gap-4 sm:grid-cols-2">
            <label class="block sm:col-span-2"><span class="mb-1.5 block text-xs font-bold uppercase tracking-wide text-slate-500">Item</span><select name="item_id" class="field" required>${items.map((item) => `<option value="${item.id}">${esc(item.name)} (${item.active_quantity} ${esc(item.unit)} active)</option>`).join('')}</select></label>
            <label class="block"><span class="mb-1.5 block text-xs font-bold uppercase tracking-wide text-slate-500">Quantity</span><input name="quantity" type="number" min="1" step="1" class="field font-mono" required /></label>
            <label class="block"><span class="mb-1.5 block text-xs font-bold uppercase tracking-wide text-slate-500">Recipient</span><input name="recipient" class="field" placeholder="Student name / case note" /></label>
            <label class="block sm:col-span-2"><span class="mb-1.5 block text-xs font-bold uppercase tracking-wide text-slate-500">Notes</span><textarea name="notes" class="field" rows="3" placeholder="Reason for dispensing, follow-up required…"></textarea></label>
            <div class="sm:col-span-2"><button class="btn btn-primary w-full" type="submit"><i data-lucide="hand-coins" class="h-4 w-4"></i>Process checkout</button></div>
          </form>
        </section>
      </div>`;
    refreshIcons();
  }

  async function renderBatches() {
    viewContainer.innerHTML = loadingBlock('Loading batches');
    await loadBatchRows();
  }

  async function loadBatchRows() {
    const params = new URLSearchParams();
    if (state.batchFilters.search) params.set('search', state.batchFilters.search);
    if (state.batchFilters.status) params.set('status', state.batchFilters.status);
    const data = await api(`/api/inventory/batches?${params.toString()}`);
    const tbody = $('#batches-tbody');
    if (!tbody) return;
    tbody.innerHTML = data.batches.length ? data.batches.map((batch) => `
      <tr>
        <td class="font-mono font-bold">${esc(batch.batch_number)}</td>
        <td><p class="font-semibold">${esc(batch.item_name)}</p><p class="font-mono text-xs text-slate-400">${esc(batch.sku)}</p></td>
        <td class="font-mono font-bold">${batch.quantity} ${esc(batch.unit)}</td>
        <td class="font-mono text-xs">${esc(fmtDate(batch.expiry_date))}</td>
        <td>${badges.batch(batch.batch_status, batch.days_to_expiry)}</td>
        <td>${esc(batch.supplier)}</td>
        <td class="font-mono text-xs">${esc(fmtDateTime(batch.received_at))}</td>
        <td class="text-right">
          <div class="flex justify-end gap-2">
            ${canOperate() && batch.batch_status === 'expired' && batch.quantity > 0 ? `<button type="button" data-action="dispose-batch" data-id="${batch.id}" class="btn btn-danger h-8 px-3 text-xs">Dispose</button>` : ''}
            ${isAdmin() ? `<button type="button" data-action="adjust-batch" data-batch='${esc(JSON.stringify(batch))}' class="btn btn-ghost h-8 px-3 text-xs">Adjust</button>` : ''}
          </div>
        </td>
      </tr>`).join('') : `<tr><td colspan="8" class="py-10 text-center text-slate-500">No batches found.</td></tr>`;
    refreshIcons();
  }

  async function renderBatchesView() {
    viewContainer.innerHTML = `
      <div class="space-y-5">
        <section class="glass rounded-3xl p-4">
          <div class="grid gap-3 md:grid-cols-[1fr_220px_auto]">
            <input id="batch-search" class="field" placeholder="Search batch, item, supplier…" value="${esc(state.batchFilters.search)}" />
            <select id="batch-status" class="field">
              <option value="">All batches</option>
              <option value="active" ${state.batchFilters.status === 'active' ? 'selected' : ''}>Active</option>
              <option value="expiring" ${state.batchFilters.status === 'expiring' ? 'selected' : ''}>Expiring ≤30d</option>
              <option value="expired" ${state.batchFilters.status === 'expired' ? 'selected' : ''}>Expired</option>
            </select>
            <button type="button" data-action="refresh-batches" class="btn btn-ghost"><i data-lucide="refresh-cw" class="h-4 w-4"></i>Reset</button>
          </div>
        </section>
        <section class="glass overflow-hidden rounded-3xl">
          <div class="border-b border-slate-200 p-5 dark:border-slate-800"><h2 class="font-display text-lg font-extrabold">Batch-level stock</h2><p class="text-xs text-slate-500">Expired batches are blocked from checkout and should be disposed promptly.</p></div>
          <div class="table-wrap"><table class="table-base"><thead><tr><th>Batch</th><th>Item</th><th>Qty</th><th>Expiry</th><th>Status</th><th>Supplier</th><th>Received</th><th class="text-right">Actions</th></tr></thead><tbody id="batches-tbody"><tr><td colspan="8" class="py-10 text-center text-slate-500">Loading…</td></tr></tbody></table></div>
        </section>
      </div>`;
    const search = $('#batch-search');
    const status = $('#batch-status');
    let timer = null;
    const apply = async () => {
      state.batchFilters = { search: search?.value.trim() || '', status: status?.value || '' };
      await loadBatchRows();
    };
    search?.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(apply, 250); });
    status?.addEventListener('change', apply);
    await loadBatchRows();
  }

  async function renderAlerts() {
    viewContainer.innerHTML = loadingBlock('Scanning alerts');
    const data = await api('/api/alerts');
    const s = data.summary;
    viewContainer.innerHTML = `
      <div class="space-y-6">
        <section class="grid gap-4 sm:grid-cols-3">
          ${[
            ['Expired batches', s.expired, 'alert-octagon', 'text-red-500 bg-red-50 dark:bg-red-950', 'Immediate disposal required'],
            ['Expiring within 30 days', s.expiring_soon, 'clock-3', 'text-amber-500 bg-amber-50 dark:bg-amber-950', 'Plan redistribution or reorder'],
            ['Low stock items', s.low_stock, 'trending-down', 'text-indigo-500 bg-indigo-50 dark:bg-indigo-950', 'At or below minimum threshold'],
          ].map(([label, value, icon, color, hint]) => `
            <article class="glass card-hover rounded-3xl p-5"><div class="flex items-center justify-between"><div><p class="text-xs font-bold uppercase tracking-wide text-slate-400">${esc(label)}</p><p class="font-display mt-2 text-3xl font-extrabold">${esc(value)}</p><p class="mt-1 text-xs text-slate-500">${esc(hint)}</p></div><div class="flex h-12 w-12 items-center justify-center rounded-2xl ${color}"><i data-lucide="${icon}" class="h-6 w-6"></i></div></div></article>`).join('')}
        </section>
        <section class="glass rounded-3xl p-5">
          <div class="mb-4 flex items-center justify-between"><div><h2 class="font-display text-lg font-extrabold text-red-600 dark:text-red-400">Expired stock — critical</h2><p class="text-xs text-slate-500">These batches are blocked from checkout.</p></div></div>
          ${data.expired.length ? `<div class="table-wrap"><table class="table-base"><thead><tr><th>Batch</th><th>Item</th><th>Qty</th><th>Expired on</th><th>Supplier</th><th class="text-right">Action</th></tr></thead><tbody>
            ${data.expired.map((batch) => `<tr><td class="font-mono font-bold">${esc(batch.batch_number)}</td><td><p class="font-semibold">${esc(batch.item_name)}</p><p class="font-mono text-xs text-slate-400">${esc(batch.sku)}</p></td><td class="font-mono font-bold">${batch.quantity} ${esc(batch.unit)}</td><td class="font-mono text-xs">${esc(fmtDate(batch.expiry_date))}</td><td>${esc(batch.supplier)}</td><td class="text-right"><button type="button" data-action="dispose-batch" data-id="${batch.id}" class="btn btn-danger h-8 px-3 text-xs">Dispose</button></td></tr>`).join('')}
          </tbody></table></div>` : emptyState('shield-check', 'No expired stock', 'Expired batches have been cleared.')}
        </section>
        <section class="glass rounded-3xl p-5">
          <div class="mb-4"><h2 class="font-display text-lg font-extrabold text-amber-600 dark:text-amber-400">Expiring within 30 days</h2><p class="text-xs text-slate-500">Use FEFO checkout first or move stock to high-traffic kits.</p></div>
          ${data.expiring_soon.length ? `<div class="table-wrap"><table class="table-base"><thead><tr><th>Batch</th><th>Item</th><th>Qty</th><th>Expires</th><th>Window</th><th>Supplier</th></tr></thead><tbody>
            ${data.expiring_soon.map((batch) => `<tr><td class="font-mono font-bold">${esc(batch.batch_number)}</td><td><p class="font-semibold">${esc(batch.item_name)}</p><p class="font-mono text-xs text-slate-400">${esc(batch.sku)}</p></td><td class="font-mono font-bold">${batch.quantity} ${esc(batch.unit)}</td><td class="font-mono text-xs">${esc(fmtDate(batch.expiry_date))}</td><td>${badges.batch(batch.batch_status, batch.days_to_expiry)}</td><td>${esc(batch.supplier)}</td></tr>`).join('')}
          </tbody></table></div>` : emptyState('clock-3', 'No near-expiry batches', 'Nothing expires in the next 30 days.')}
        </section>
        <section class="glass rounded-3xl p-5">
          <div class="mb-4"><h2 class="font-display text-lg font-extrabold">Low stock watchlist</h2><p class="text-xs text-slate-500">Items at or below their configured minimum threshold.</p></div>
          ${data.low_stock.length ? `<div class="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            ${data.low_stock.map((item) => `
              <article class="rounded-2xl border border-slate-200 p-4 dark:border-slate-800">
                <div class="flex items-start justify-between gap-3"><div><p class="font-bold">${esc(item.name)}</p><p class="font-mono text-xs text-slate-400">${esc(item.sku)}</p></div>${badges.stock(item.stock_status)}</div>
                <div class="mt-4 flex items-end justify-between"><p class="font-mono text-2xl font-extrabold">${item.active_quantity}<span class="text-sm text-slate-400">/${item.min_threshold} ${esc(item.unit)}</span></p><p class="text-xs text-slate-500">${item.nearest_expiry ? `Next expiry ${esc(fmtDate(item.nearest_expiry))}` : 'No active batches'}</p></div>
              </article>`).join('')}
          </div>` : emptyState('shield-check', 'No low-stock items', 'All active items are above threshold.')}
        </section>
      </div>`;
    refreshAlertBadge();
  }

  async function renderAudit() {
    viewContainer.innerHTML = loadingBlock('Loading audit filters');
    const [usersData, itemsData] = await Promise.all([api('/api/audit-logs/users'), api('/api/audit-logs/filters')]);
    state.auditUsers = usersData.users;
    state.auditItems = itemsData.items;
    renderAuditShell();
    await loadAudit();
  }

  function renderAuditShell() {
    viewContainer.innerHTML = `
      <div class="space-y-5">
        <section class="glass rounded-3xl p-4">
          <form id="audit-filter-form" data-form="audit-filter-form" class="grid gap-3 lg:grid-cols-[170px_170px_190px_220px_220px_auto_auto]">
            <input type="date" name="start_date" class="field font-mono" value="${esc(state.auditFilters.start_date)}" />
            <input type="date" name="end_date" class="field font-mono" value="${esc(state.auditFilters.end_date)}" />
            <select name="action_type" class="field">
              <option value="">All actions</option>
              ${['INTAKE', 'CHECKOUT', 'EXPIRED_DISPOSAL', 'ADJUSTMENT'].map((action) => `<option value="${action}" ${state.auditFilters.action_type === action ? 'selected' : ''}>${action}</option>`).join('')}
            </select>
            <select name="user_id" class="field"><option value="">All staff</option>${state.auditUsers.map((user) => `<option value="${user.id}" ${String(state.auditFilters.user_id) === String(user.id) ? 'selected' : ''}>${esc(user.name)}</option>`).join('')}</select>
            <select name="item_id" class="field"><option value="">All items</option>${state.auditItems.map((item) => `<option value="${item.id}" ${String(state.auditFilters.item_id) === String(item.id) ? 'selected' : ''}>${esc(item.name)}</option>`).join('')}</select>
            <button class="btn btn-primary" type="submit"><i data-lucide="filter" class="h-4 w-4"></i>Filter</button>
            <button type="button" data-action="export-pdf" class="btn btn-ghost"><i data-lucide="file-down" class="h-4 w-4"></i>Export PDF</button>
          </form>
        </section>
        <section class="glass overflow-hidden rounded-3xl">
          <div class="flex flex-col gap-2 border-b border-slate-200 p-5 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800">
            <div><h2 class="font-display text-lg font-extrabold">Inventory movement ledger</h2><p class="text-xs text-slate-500"><span id="audit-total">0</span> matching records</p></div>
            <div class="flex gap-2">
              <button type="button" data-action="audit-prev" class="btn btn-ghost h-9 px-3 text-sm"><i data-lucide="chevron-left" class="h-4 w-4"></i>Prev</button>
              <button type="button" data-action="audit-next" class="btn btn-ghost h-9 px-3 text-sm">Next<i data-lucide="chevron-right" class="h-4 w-4"></i></button>
            </div>
          </div>
          <div id="audit-results" class="p-5"></div>
        </section>
      </div>`;
    refreshIcons();
  }

  async function loadAudit() {
    const params = new URLSearchParams(state.auditFilters);
    params.set('limit', String(state.auditLimit));
    params.set('offset', String(state.auditOffset));
    const data = await api(`/api/audit-logs?${params.toString()}`);
    state.auditTotal = data.total;
    const totalEl = $('#audit-total');
    if (totalEl) totalEl.textContent = data.total;
    const results = $('#audit-results');
    if (!results) return;
    results.innerHTML = data.rows.length ? `
      <div class="table-wrap"><table class="table-base"><thead><tr><th>Timestamp</th><th>Staff</th><th>Action</th><th>Item</th><th>Batch</th><th class="text-right">Qty</th><th>Notes</th></tr></thead><tbody>
        ${data.rows.map((log) => `
          <tr>
            <td class="font-mono text-xs whitespace-nowrap">${esc(fmtDateTime(log.timestamp))}</td>
            <td><p class="font-semibold">${esc(log.user_name || 'System')}</p><p class="text-xs text-slate-400">${esc(log.user_role || '')}</p></td>
            <td>${badges.action(log.action_type)}</td>
            <td><p class="font-semibold">${esc(log.item_name)}</p><p class="font-mono text-xs text-slate-400">${esc(log.sku)} • ${esc(log.unit)}</p></td>
            <td class="font-mono text-xs">${esc(log.batch_number || '—')}</td>
            <td class="text-right font-mono font-bold ${log.quantity_changed < 0 ? 'text-red-500' : 'text-emerald-600'}">${log.quantity_changed > 0 ? '+' : ''}${esc(log.quantity_changed)}</td>
            <td class="max-w-[280px] truncate text-xs text-slate-500" title="${esc(log.notes || '')}">${esc(log.notes || '—')}</td>
          </tr>`).join('')}
      </tbody></table></div>` : emptyState('scroll-text', 'No records found', 'Try widening the date range or clearing filters.');
    refreshIcons();
  }

  async function renderUsers() {
    viewContainer.innerHTML = loadingBlock('Loading users');
    const data = await api('/api/users');
    viewContainer.innerHTML = `
      <div class="space-y-5">
        <section class="glass rounded-3xl p-5">
          <div class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"><div><h2 class="font-display text-lg font-extrabold">Role-based access control</h2><p class="text-xs text-slate-500">Admin manages accounts; staff operate inventory; viewers get read-only access.</p></div><button type="button" data-action="new-user" class="btn btn-primary"><i data-lucide="user-plus" class="h-4 w-4"></i>New user</button></div>
        </section>
        <section class="glass overflow-hidden rounded-3xl">
          <div class="table-wrap"><table class="table-base"><thead><tr><th>User</th><th>Role</th><th>Created</th><th class="text-right">Actions</th></tr></thead><tbody>
            ${data.users.map((user) => `
              <tr>
                <td><div class="flex items-center gap-3"><div class="flex h-9 w-9 items-center justify-center rounded-full bg-indigo-100 font-display text-xs font-extrabold text-indigo-700 dark:bg-indigo-950 dark:text-indigo-200">${esc(initials(user.name))}</div><div><p class="font-bold">${esc(user.name)}</p><p class="text-xs text-slate-400">${esc(user.email)}</p></div></div></td>
                <td>${badges.role(user.role)}</td>
                <td class="font-mono text-xs">${esc(fmtDate(user.created_at))}</td>
                <td class="text-right"><div class="flex justify-end gap-2"><button type="button" data-action="edit-user" data-user='${esc(JSON.stringify(user))}' class="btn btn-ghost h-8 px-3 text-xs"><i data-lucide="pencil" class="h-3.5 w-3.5"></i>Edit</button><button type="button" data-action="delete-user" data-id="${user.id}" class="btn btn-ghost h-8 px-3 text-xs text-red-600"><i data-lucide="trash-2" class="h-3.5 w-3.5"></i></button></div></td>
              </tr>`).join('')}
          </tbody></table></div>
        </section>
      </div>`;
    refreshIcons();
  }

  async function renderKits() {
    viewContainer.innerHTML = loadingBlock('Loading first-aid kit locations');
    const data = await api('/api/first-aid-kits');
    viewContainer.innerHTML = `
      <div class="space-y-6">
        <section class="glass rounded-3xl p-5">
          <div class="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between"><div><h2 class="font-display text-lg font-extrabold">Public first-aid kit directory</h2><p class="text-xs text-slate-500">Live locations and access notes for campus responders.</p></div><span class="badge badge-info"><i data-lucide="map-pin" class="h-3 w-3"></i>${data.kits.length} active kits</span></div>
        </section>
        <section class="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          ${data.kits.map((kit) => `
            <article class="glass card-hover rounded-3xl p-5">
              <div class="flex items-start justify-between gap-3">
                <div class="flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-100 text-emerald-600 dark:bg-emerald-950"><i data-lucide="briefcase-medical" class="h-6 w-6"></i></div>
                <span class="badge badge-healthy"><i data-lucide="check-circle-2" class="h-3 w-3"></i>Available</span>
              </div>
              <h3 class="font-display mt-4 text-lg font-extrabold">${esc(kit.name)}</h3>
              <p class="mt-1 flex items-center gap-1 text-sm font-semibold text-slate-500"><i data-lucide="building-2" class="h-4 w-4"></i>${esc(kit.building)}</p>
              <p class="mt-1 flex items-center gap-1 text-sm text-slate-500"><i data-lucide="door-open" class="h-4 w-4"></i>${esc(kit.room)}</p>
              <p class="mt-3 text-sm text-slate-600 dark:text-slate-300">${esc(kit.description)}</p>
              <div class="mt-4 rounded-2xl bg-slate-50 p-3 text-xs text-slate-500 dark:bg-slate-900/60"><span class="font-bold uppercase tracking-wide">Access:</span> ${esc(kit.access_notes || 'Public during building hours.')}</div>
            </article>`).join('')}
        </section>
      </div>`;
    refreshIcons();
  }

  const renderers = {
    dashboard: renderDashboard,
    inventory: renderInventoryView,
    operations: renderOperations,
    batches: renderBatchesView,
    alerts: renderAlerts,
    audit: renderAudit,
    users: renderUsers,
    kits: renderKits,
  };

  function openModal(content, title = 'Details', footer = '') {
    $('#modal-root').innerHTML = `
      <div class="fixed inset-0 z-[70] flex items-center justify-center p-4">
        <div class="absolute inset-0 bg-slate-950/50 backdrop-blur-sm" data-action="modal-close"></div>
        <div class="glass relative max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-[1.75rem] p-6 shadow-glass sm:p-7">
          <div class="mb-5 flex items-start justify-between gap-4">
            <div><h3 class="font-display text-xl font-extrabold">${esc(title)}</h3></div>
            <button type="button" data-action="modal-close" class="btn btn-ghost h-9 w-9 rounded-xl p-0"><i data-lucide="x" class="h-4 w-4"></i></button>
          </div>
          ${content}
          ${footer ? `<div class="mt-6 flex flex-wrap justify-end gap-2 border-t border-slate-200 pt-5 dark:border-slate-800">${footer}</div>` : ''}
        </div>
      </div>`;
    refreshIcons();
  }

  function closeModal() {
    $('#modal-root').innerHTML = '';
  }

  function itemFormFields(item = {}) {
    const categories = state.categories.length ? state.categories : ['Wound Care', 'OTC Meds', 'Emergency', 'PPE', 'Diagnostics', 'Other'];
    return `
      <div class="grid gap-4 sm:grid-cols-2">
        <label class="block"><span class="mb-1.5 block text-xs font-bold uppercase tracking-wide text-slate-500">SKU</span><input name="sku" class="field font-mono" required value="${esc(item.sku || '')}" placeholder="WND-GAUZE-4" /></label>
        <label class="block"><span class="mb-1.5 block text-xs font-bold uppercase tracking-wide text-slate-500">Name</span><input name="name" class="field" required value="${esc(item.name || '')}" /></label>
        <label class="block"><span class="mb-1.5 block text-xs font-bold uppercase tracking-wide text-slate-500">Category</span><select name="category" class="field">${categories.map((category) => `<option value="${esc(category)}" ${item.category === category ? 'selected' : ''}>${esc(category)}</option>`).join('')}</select></label>
        <label class="block"><span class="mb-1.5 block text-xs font-bold uppercase tracking-wide text-slate-500">Unit</span><input name="unit" class="field" required value="${esc(item.unit || '')}" placeholder="box, tablet, kit" /></label>
        <label class="block"><span class="mb-1.5 block text-xs font-bold uppercase tracking-wide text-slate-500">Min threshold</span><input name="min_threshold" type="number" min="0" step="1" class="field font-mono" required value="${esc(item.min_threshold ?? 0)}" /></label>
        <label class="block"><span class="mb-1.5 block text-xs font-bold uppercase tracking-wide text-slate-500">Location</span><input name="location" class="field" value="${esc(item.location || '')}" /></label>
        <label class="block sm:col-span-2"><span class="mb-1.5 block text-xs font-bold uppercase tracking-wide text-slate-500">Description</span><textarea name="description" class="field" rows="3">${esc(item.description || '')}</textarea></label>
        ${item.id ? `<label class="flex items-center gap-3 rounded-2xl border border-slate-200 p-3 text-sm font-semibold dark:border-slate-800"><input type="checkbox" name="is_active" value="1" ${Number(item.is_active ?? 1) ? 'checked' : ''} class="h-4 w-4 accent-indigo-600" /> Active item</label>` : ''}
      </div>`;
  }

  function openItemModal(item = null) {
    openModal(`
      <form data-form="item-form" data-item-id="${item?.id || ''}" class="space-y-4">
        ${itemFormFields(item)}
        <div class="flex justify-end gap-2 pt-2">
          <button type="button" class="btn btn-ghost" data-action="modal-close">Cancel</button>
          <button class="btn btn-primary" type="submit"><i data-lucide="save" class="h-4 w-4"></i>${item ? 'Save changes' : 'Create item'}</button>
        </div>
      </form>`, item ? 'Edit inventory item' : 'New inventory item');
  }

  function openDisposeModal(batchId) {
    openModal(`
      <form data-form="dispose-form" data-batch-id="${batchId}" class="space-y-4">
        <div class="rounded-2xl border border-red-200 bg-red-50 p-4 text-sm text-red-800 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-200"><span class="font-bold">Expired disposal.</span> This removes stock from sellable inventory and writes an EXPIRED_DISPOSAL audit record.</div>
        <label class="block"><span class="mb-1.5 block text-xs font-bold uppercase tracking-wide text-slate-500">Quantity (blank = all remaining)</span><input name="quantity" type="number" min="1" step="1" class="field font-mono" placeholder="All" /></label>
        <label class="block"><span class="mb-1.5 block text-xs font-bold uppercase tracking-wide text-slate-500">Notes</span><textarea name="notes" class="field" rows="3" placeholder="Reason, witness, disposal method…"></textarea></label>
        <div class="flex justify-end gap-2 pt-2"><button type="button" class="btn btn-ghost" data-action="modal-close">Cancel</button><button class="btn btn-danger" type="submit"><i data-lucide="trash-2" class="h-4 w-4"></i>Dispose stock</button></div>
      </form>`, 'Dispose expired batch');
  }

  function openAdjustModal(batch) {
    openModal(`
      <form data-form="adjust-form" data-batch-id="${batch.id}" class="grid gap-4 sm:grid-cols-2">
        <label class="block"><span class="mb-1.5 block text-xs font-bold uppercase tracking-wide text-slate-500">Batch number</span><input name="batch_number" class="field font-mono" value="${esc(batch.batch_number)}" /></label>
        <label class="block"><span class="mb-1.5 block text-xs font-bold uppercase tracking-wide text-slate-500">Quantity on hand</span><input name="quantity" type="number" min="0" step="1" class="field font-mono" value="${batch.quantity}" /></label>
        <label class="block"><span class="mb-1.5 block text-xs font-bold uppercase tracking-wide text-slate-500">Expiry date</span><input name="expiry_date" type="date" class="field font-mono" value="${esc(batch.expiry_date)}" /></label>
        <label class="block"><span class="mb-1.5 block text-xs font-bold uppercase tracking-wide text-slate-500">Supplier</span><input name="supplier" class="field" value="${esc(batch.supplier)}" /></label>
        <label class="block sm:col-span-2"><span class="mb-1.5 block text-xs font-bold uppercase tracking-wide text-slate-500">Adjustment notes</span><textarea name="notes" class="field" rows="3" placeholder="Cycle count, damage, correction reason…"></textarea></label>
        <div class="sm:col-span-2 flex justify-end gap-2 pt-2"><button type="button" class="btn btn-ghost" data-action="modal-close">Cancel</button><button class="btn btn-primary" type="submit"><i data-lucide="save" class="h-4 w-4"></i>Save adjustment</button></div>
      </form>`, 'Adjust batch');
  }

  function openUserModal(user = null) {
    openModal(`
      <form data-form="user-form" data-user-id="${user?.id || ''}" class="grid gap-4 sm:grid-cols-2">
        <label class="block sm:col-span-2"><span class="mb-1.5 block text-xs font-bold uppercase tracking-wide text-slate-500">Full name</span><input name="name" class="field" required value="${esc(user?.name || '')}" /></label>
        <label class="block sm:col-span-2"><span class="mb-1.5 block text-xs font-bold uppercase tracking-wide text-slate-500">Email</span><input name="email" type="email" class="field" required value="${esc(user?.email || '')}" /></label>
        <label class="block"><span class="mb-1.5 block text-xs font-bold uppercase tracking-wide text-slate-500">Role</span><select name="role" class="field">${['admin', 'staff', 'viewer'].map((role) => `<option value="${role}" ${user?.role === role ? 'selected' : ''}>${role}</option>`).join('')}</select></label>
        <label class="block"><span class="mb-1.5 block text-xs font-bold uppercase tracking-wide text-slate-500">Password ${user ? '(leave blank to keep)' : ''}</span><input name="password" type="password" class="field" minlength="8" placeholder="${user ? '••••••••' : 'Min. 8 characters'}" ${user ? '' : 'required'} /></label>
        <div class="sm:col-span-2 flex justify-end gap-2 pt-2"><button type="button" class="btn btn-ghost" data-action="modal-close">Cancel</button><button class="btn btn-primary" type="submit"><i data-lucide="save" class="h-4 w-4"></i>${user ? 'Save user' : 'Create user'}</button></div>
      </form>`, user ? 'Edit user' : 'New user');
  }

  async function handleForm(type, form) {
    const data = Object.fromEntries(new FormData(form));
    const refreshCurrent = async () => {
      closeModal();
      await showView(state.view);
      refreshAlertBadge();
    };

    if (type === 'login') {
      await login(data.email, data.password);
      return;
    }

    if (type === 'item-form') {
      const id = form.dataset.itemId;
      const payload = { ...data, min_threshold: Number(data.min_threshold), is_active: data.is_active === '1' };
      if (id) await api(`/api/inventory/items/${id}`, { method: 'PUT', body: payload });
      else await api('/api/inventory/items', { method: 'POST', body: payload });
      toast(id ? 'Item updated' : 'Item created', 'success');
      return refreshCurrent();
    }

    if (type === 'intake-form') {
      await api('/api/inventory/intake', { method: 'POST', body: { ...data, quantity: Number(data.quantity) } });
      toast('Intake recorded and added to FEFO rotation', 'success');
      form.reset();
      refreshAlertBadge();
      return;
    }

    if (type === 'checkout-form') {
      const body = { item_id: data.item_id, quantity: Number(data.quantity), notes: data.notes, recipient: data.recipient };
      const result = await api('/api/inventory/checkout', { method: 'POST', body });
      toast(`Checked out ${result.requested} units across ${result.consumed.length} batch${result.consumed.length === 1 ? '' : 'es'}`, 'success');
      form.reset();
      refreshAlertBadge();
      return;
    }

    if (type === 'dispose-form') {
      const body = { notes: data.notes };
      if (data.quantity) body.quantity = Number(data.quantity);
      await api(`/api/inventory/batches/${form.dataset.batchId}/dispose`, { method: 'POST', body });
      toast('Expired stock disposed and audit logged', 'success');
      return refreshCurrent();
    }

    if (type === 'adjust-form') {
      const body = {
        batch_number: data.batch_number,
        quantity: Number(data.quantity),
        expiry_date: data.expiry_date,
        supplier: data.supplier,
        notes: data.notes,
      };
      await api(`/api/inventory/batches/${form.dataset.batchId}`, { method: 'PATCH', body });
      toast('Batch adjustment saved', 'success');
      return refreshCurrent();
    }

    if (type === 'audit-filter-form') {
      state.auditFilters = {
        start_date: data.start_date || '',
        end_date: data.end_date || '',
        action_type: data.action_type || '',
        user_id: data.user_id || '',
        item_id: data.item_id || '',
      };
      state.auditOffset = 0;
      await loadAudit();
      return;
    }

    if (type === 'user-form') {
      const id = form.dataset.userId;
      const body = { name: data.name, email: data.email, role: data.role };
      if (data.password) body.password = data.password;
      if (id) await api(`/api/users/${id}`, { method: 'PUT', body });
      else await api('/api/users', { method: 'POST', body });
      toast(id ? 'User updated' : 'User created', 'success');
      return refreshCurrent();
    }
  }

  async function handleAction(action, el) {
    if (action === 'demo-login') {
      await login(el.dataset.email, el.dataset.password);
      return;
    }
    if (action === 'logout') return logout();
    if (action === 'toggle-theme') {
      const isDark = document.documentElement.classList.toggle('dark');
      localStorage.setItem('medpulse-theme', isDark ? 'dark' : 'light');
      return;
    }
    if (action === 'toggle-sidebar') return setSidebar(!state.sidebarOpen);
    if (action === 'modal-close') return closeModal();
    if (action === 'refresh-view') return showView(state.view);
    if (action === 'goto-alerts') return navigate('alerts');
    if (action === 'goto-operations') { closeModal(); return navigate('operations'); }
    if (action === 'refresh-inventory') {
      state.inventoryFilters = { search: '', category: '', status: '' };
      return renderInventoryView();
    }
    if (action === 'refresh-batches') {
      state.batchFilters = { search: '', status: '' };
      return renderBatchesView();
    }
    if (action === 'item-detail') return openItemDetail(el.dataset.id);
    if (action === 'new-item') return openItemModal(null);
    if (action === 'edit-item') return openItemModal(JSON.parse(el.dataset.item));
    if (action === 'delete-item') {
      if (!window.confirm('Deactivate this item? Historical batches and audit logs are preserved.')) return;
      await api(`/api/inventory/items/${el.dataset.id}`, { method: 'DELETE' });
      toast('Item deactivated', 'success');
      return showView(state.view);
    }
    if (action === 'dispose-batch') return openDisposeModal(el.dataset.id);
    if (action === 'adjust-batch') return openAdjustModal(JSON.parse(el.dataset.batch));
    if (action === 'export-pdf') {
      const params = new URLSearchParams(state.auditFilters);
      await downloadPdf(`/api/reports/audit-pdf?${params.toString()}`);
      toast('Audit PDF downloaded', 'success');
      return;
    }
    if (action === 'audit-prev') {
      state.auditOffset = Math.max(0, state.auditOffset - state.auditLimit);
      return loadAudit();
    }
    if (action === 'audit-next') {
      if (state.auditOffset + state.auditLimit >= state.auditTotal) return;
      state.auditOffset += state.auditLimit;
      return loadAudit();
    }
    if (action === 'new-user') return openUserModal(null);
    if (action === 'edit-user') return openUserModal(JSON.parse(el.dataset.user));
    if (action === 'delete-user') {
      if (!window.confirm('Delete this user? This cannot be undone.')) return;
      await api(`/api/users/${el.dataset.id}`, { method: 'DELETE' });
      toast('User deleted', 'success');
      return renderUsers();
    }
  }

  function navigate(view) {
    if (window.location.hash === `#${view}`) return showView(view);
    window.location.hash = view;
  }

  async function boot() {
    const savedTheme = localStorage.getItem('medpulse-theme');
    if (savedTheme === 'dark' || (!savedTheme && window.matchMedia('(prefers-color-scheme: dark)').matches)) {
      document.documentElement.classList.add('dark');
    }

    document.addEventListener('submit', async (event) => {
      const form = event.target;
      if (!(form instanceof HTMLFormElement) || !form.dataset.form) return;
      event.preventDefault();
      try {
        await handleForm(form.dataset.form, form);
      } catch (error) {
        toast(error.message, 'error');
        if (error.status === 401 && form.dataset.form !== 'login') showLoginAfterExpired();
      }
    });

    document.addEventListener('click', async (event) => {
      const el = event.target.closest('[data-action]');
      if (!el) return;
      if (el.tagName === 'A' && el.getAttribute('href')?.startsWith('#')) return;
      event.preventDefault();
      try {
        await handleAction(el.dataset.action, el);
      } catch (error) {
        toast(error.message, 'error');
        if (error.status === 401) showLoginAfterExpired();
      }
    });

    window.addEventListener('hashchange', () => {
      if (!state.user) return;
      showView((window.location.hash || '#inventory').slice(1));
    });

    backdrop?.addEventListener('click', () => setSidebar(false));

    try {
      const data = await api('/api/auth/me');
      state.user = data.user;
      showApp();
    } catch (_) {
      renderLogin();
    }
  }

  document.addEventListener('DOMContentLoaded', boot);
})();
