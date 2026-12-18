export function renderDashboardHtml(): string {
  return `<!doctype html>
<html lang="en" class="dark">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
  <meta name="theme-color" content="#09090b" />
  <title>Star Cineplex · Ticket Release Notifier</title>
  <style>
    :root {
      --bg: #09090b;
      --surface: #111114;
      --surface-2: #18181b;
      --surface-hover: #202026;
      --border: rgba(255, 255, 255, 0.08);
      --border-strong: rgba(255, 255, 255, 0.14);
      --text: #fafafa;
      --muted: #a1a1aa;
      --dim: #71717a;
      --brand: #9353d3;
      --brand-soft: rgba(147, 83, 211, 0.16);
      --emerald: #10b981;
      --emerald-soft: rgba(16, 185, 129, 0.14);
      --amber: #f59e0b;
      --amber-soft: rgba(245, 158, 11, 0.14);
      --rose: #f43f5e;
      --rose-soft: rgba(244, 63, 94, 0.14);
      --radius: 12px;
    }
    * { box-sizing: border-box; }
    html, body {
      margin: 0;
      padding: 0;
      background: var(--bg);
      color: var(--text);
      font-family: Inter, ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, sans-serif;
      font-size: 14px;
      line-height: 1.5;
      -webkit-font-smoothing: antialiased;
    }
    a { color: inherit; text-decoration: none; }
    button, input, select { font: inherit; color: inherit; }
    .tabular { font-variant-numeric: tabular-nums; }

    /* Layout */
    .shell { display: flex; min-height: 100vh; }
    .sidebar {
      width: 248px;
      flex-shrink: 0;
      background: var(--surface);
      border-right: 1px solid var(--border);
      padding: 20px 14px;
      display: flex;
      flex-direction: column;
      gap: 20px;
      position: sticky;
      top: 0;
      height: 100vh;
    }
    .brand {
      display: flex;
      align-items: center;
      gap: 10px;
      padding: 4px 8px;
    }
    .brand-icon {
      width: 30px;
      height: 30px;
      border-radius: 8px;
      background: linear-gradient(135deg, #7f3e98, #a855f7);
      display: grid;
      place-items: center;
      font-weight: 700;
      font-size: 15px;
      box-shadow: 0 0 20px rgba(168, 85, 247, 0.35);
    }
    .brand-title { font-weight: 600; font-size: 14px; letter-spacing: -0.01em; }
    .brand-sub { font-size: 11px; color: var(--dim); }

    .nav { display: flex; flex-direction: column; gap: 4px; }
    .nav-btn {
      display: flex;
      align-items: center;
      gap: 10px;
      padding: 9px 12px;
      border-radius: 8px;
      border: 1px solid transparent;
      background: transparent;
      color: var(--muted);
      cursor: pointer;
      text-align: left;
      transition: background 0.15s, color 0.15s, border-color 0.15s;
    }
    .nav-btn:hover { background: var(--surface-2); color: var(--text); }
    .nav-btn.active {
      background: var(--surface-2);
      color: var(--text);
      border-color: var(--border-strong);
      font-weight: 500;
    }

    .sidebar-footer {
      margin-top: auto;
      padding: 12px;
      border-radius: 10px;
      background: var(--surface-2);
      border: 1px solid var(--border);
      display: flex;
      flex-direction: column;
      gap: 8px;
    }

    .main {
      flex: 1;
      min-width: 0;
      padding: 24px 28px 64px;
      max-width: 1280px;
      margin: 0 auto;
    }

    .mobile-bar {
      display: none;
      position: sticky;
      top: 0;
      z-index: 20;
      background: rgba(9, 9, 11, 0.9);
      backdrop-filter: blur(12px);
      border-bottom: 1px solid var(--border);
      padding: 12px 16px;
    }
    .mobile-top { display: flex; align-items: center; justify-content: space-between; margin-bottom: 10px; }
    .mobile-tabs { display: grid; grid-template-columns: repeat(4, 1fr); gap: 6px; }
    .mobile-tabs .nav-btn { justify-content: center; padding: 7px 6px; font-size: 12px; }

    @media (max-width: 820px) {
      .sidebar { display: none; }
      .mobile-bar { display: block; }
      .shell { flex-direction: column; }
      .main { padding: 18px 14px 48px; }
    }

    /* Header & Controls */
    .page-header {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      margin-bottom: 22px;
    }
    .page-title { font-size: 20px; font-weight: 600; letter-spacing: -0.02em; margin: 0; }
    .page-desc { color: var(--muted); font-size: 13px; margin: 2px 0 0; }
    .actions { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }

    .btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
      padding: 8px 13px;
      border-radius: 8px;
      border: 1px solid var(--border-strong);
      background: var(--surface-2);
      color: var(--text);
      font-weight: 500;
      font-size: 13px;
      cursor: pointer;
      transition: background 0.15s, border-color 0.15s, opacity 0.15s;
    }
    .btn:hover:not(:disabled) { background: var(--surface-hover); }
    .btn:disabled { opacity: 0.5; cursor: not-allowed; }
    .btn-primary {
      background: var(--brand);
      border-color: rgba(255, 255, 255, 0.16);
      color: #fff;
    }
    .btn-primary:hover:not(:disabled) { background: #a855f7; }
    .btn-sm { padding: 5px 10px; font-size: 12px; }

    /* Pills & Badges */
    .pill {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 3px 9px;
      border-radius: 999px;
      font-size: 12px;
      font-weight: 500;
      border: 1px solid var(--border);
      background: var(--surface-2);
      color: var(--muted);
    }
    .pill-live { background: var(--emerald-soft); color: var(--emerald); border-color: rgba(16, 185, 129, 0.3); }
    .pill-paused { background: var(--amber-soft); color: var(--amber); border-color: rgba(245, 158, 11, 0.3); }
    .pill-error { background: var(--rose-soft); color: var(--rose); border-color: rgba(244, 63, 94, 0.3); }
    .pill-brand { background: var(--brand-soft); color: #d8b4fe; border-color: rgba(168, 85, 247, 0.3); }
    .dot { width: 7px; height: 7px; border-radius: 50%; background: currentColor; }

    /* Cards & Grids */
    .kpi-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(210px, 1fr));
      gap: 12px;
      margin-bottom: 22px;
    }
    .card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: var(--radius);
      padding: 16px;
    }
    .kpi-label { font-size: 12px; color: var(--muted); margin-bottom: 8px; }
    .kpi-value { font-size: 22px; font-weight: 600; letter-spacing: -0.02em; }
    .kpi-sub { font-size: 12px; color: var(--dim); margin-top: 4px; }

    .section-title {
      font-size: 14px;
      font-weight: 600;
      margin: 0 0 12px;
      color: var(--text);
      display: flex;
      align-items: center;
      justify-content: space-between;
    }

    /* Spotlight */
    .spotlight-grid {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(170px, 1fr));
      gap: 12px;
      margin-bottom: 24px;
    }
    .spot-card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 10px;
      overflow: hidden;
      transition: border-color 0.15s, transform 0.15s;
      display: flex;
      flex-direction: column;
    }
    .spot-card:hover { border-color: var(--border-strong); transform: translateY(-2px); }
    .spot-poster {
      width: 100%;
      aspect-ratio: 2/3;
      object-fit: cover;
      background: var(--surface-2);
    }
    .spot-body { padding: 10px; }
    .spot-title { font-weight: 600; font-size: 13px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .spot-date { font-size: 12px; color: var(--amber); margin-top: 2px; }

    /* Table */
    .table-wrap { overflow-x: auto; border: 1px solid var(--border); border-radius: var(--radius); background: var(--surface); }
    table { width: 100%; border-collapse: collapse; text-align: left; font-size: 13px; }
    th { padding: 10px 14px; color: var(--dim); font-weight: 500; border-bottom: 1px solid var(--border); font-size: 12px; }
    td { padding: 10px 14px; border-bottom: 1px solid var(--border); vertical-align: middle; }
    tr:last-child td { border-bottom: none; }

    /* Movies Page */
    .filter-bar {
      display: flex;
      flex-wrap: wrap;
      gap: 10px;
      margin-bottom: 18px;
      align-items: center;
    }
    .input, .select {
      background: var(--surface);
      border: 1px solid var(--border-strong);
      border-radius: 8px;
      padding: 8px 12px;
      font-size: 13px;
      outline: none;
    }
    .input:focus, .select:focus { border-color: var(--brand); }
    .input { min-width: 210px; flex: 1; max-width: 320px; }

    .movie-list { display: flex; flex-direction: column; gap: 14px; }
    .movie-card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: var(--radius);
      padding: 16px;
      display: grid;
      grid-template-columns: 96px 1fr;
      gap: 16px;
    }
    @media (max-width: 560px) {
      .movie-card { grid-template-columns: 1fr; }
      .movie-poster { max-width: 120px; }
    }
    .movie-poster {
      width: 96px;
      aspect-ratio: 2/3;
      border-radius: 8px;
      object-fit: cover;
      background: var(--surface-2);
      border: 1px solid var(--border);
    }
    .movie-head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 8px; }
    .movie-name { font-size: 16px; font-weight: 600; margin: 0; }
    .movie-meta { display: flex; flex-wrap: wrap; gap: 8px; font-size: 12px; color: var(--muted); margin-bottom: 12px; }

    .branch-block { margin-top: 10px; padding-top: 10px; border-top: 1px solid var(--border); }
    .branch-name { font-size: 12px; font-weight: 600; color: var(--muted); margin-bottom: 6px; }
    .slot-grid { display: flex; flex-wrap: wrap; gap: 7px; }
    .slot-chip {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 5px 10px;
      border-radius: 7px;
      background: var(--surface-2);
      border: 1px solid var(--border-strong);
      font-size: 12px;
      transition: border-color 0.15s, background 0.15s;
    }
    .slot-chip:hover { border-color: var(--brand); background: var(--brand-soft); }
    .slot-seats { color: var(--emerald); font-size: 11px; }
    .slot-closed { opacity: 0.45; pointer-events: none; }

    /* Settings */
    .settings-grid { display: grid; gap: 16px; max-width: 820px; }
    .branch-grid {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
      gap: 8px;
      margin-top: 10px;
    }
    .branch-toggle {
      padding: 10px 12px;
      border-radius: 9px;
      border: 1px solid var(--border);
      background: var(--surface-2);
      text-align: left;
      cursor: pointer;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
    }
    .branch-toggle.selected {
      border-color: var(--brand);
      background: var(--brand-soft);
    }
    .switch-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 10px 0;
      border-bottom: 1px solid var(--border);
    }
    .switch-row:last-child { border-bottom: none; }

    .toast {
      position: fixed;
      bottom: 20px;
      right: 20px;
      background: var(--surface-2);
      border: 1px solid var(--border-strong);
      padding: 10px 16px;
      border-radius: 10px;
      font-size: 13px;
      box-shadow: 0 10px 30px rgba(0,0,0,0.45);
      z-index: 50;
      display: none;
    }
    .toast.show { display: block; }
    .empty { padding: 32px; text-align: center; color: var(--dim); }
  </style>
</head>
<body>
  <div class="shell">
    <aside class="sidebar">
      <div class="brand">
        <div class="brand-icon">★</div>
        <div>
          <div class="brand-title">Star Cineplex</div>
          <div class="brand-sub">Ticket Release Notifier</div>
        </div>
      </div>

      <nav class="nav" id="desktop-nav">
        <button class="nav-btn active" data-tab="overview">Overview</button>
        <button class="nav-btn" data-tab="movies">Movies &amp; Showtimes</button>
        <button class="nav-btn" data-tab="history">Notification History</button>
        <button class="nav-btn" data-tab="settings">Settings</button>
      </nav>

      <div class="sidebar-footer">
        <div style="display:flex;align-items:center;justify-content:space-between;">
          <span style="font-size:12px;color:var(--muted);">Monitor</span>
          <span class="pill" id="sidebar-status-pill"><span class="dot"></span> Loading</span>
        </div>
        <div style="display:flex;align-items:center;justify-content:space-between;">
          <span style="font-size:12px;color:var(--muted);">Admin</span>
          <span class="pill" id="admin-badge">Locked</span>
        </div>
      </div>
    </aside>

    <div class="mobile-bar">
      <div class="mobile-top">
        <div style="display:flex;align-items:center;gap:8px;">
          <div class="brand-icon" style="width:24px;height:24px;font-size:12px;">★</div>
          <strong>Star Cineplex Notifier</strong>
        </div>
        <span class="pill" id="mobile-status-pill"><span class="dot"></span> Loading</span>
      </div>
      <div class="mobile-tabs" id="mobile-nav">
        <button class="nav-btn active" data-tab="overview">Overview</button>
        <button class="nav-btn" data-tab="movies">Movies</button>
        <button class="nav-btn" data-tab="history">History</button>
        <button class="nav-btn" data-tab="settings">Settings</button>
      </div>
    </div>

    <main class="main" id="app-main">
      <div class="empty">Loading Star Cineplex monitor data...</div>
    </main>
  </div>

  <div class="toast" id="toast"></div>

  <script>
    const state = {
      tab: "overview",
      overview: null,
      moviesData: null,
      notifications: [],
      settingsData: null,
      movieFilterStatus: "bookable",
      movieFilterBranch: "all",
      movieFilterDate: "all",
      movieSearch: "",
      adminToken: localStorage.getItem("sc_admin_token") || "",
      draftSettings: null,
      busy: false
    };

    function esc(v) {
      return String(v ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
    }

    function fmtDdMm(dateStr) {
      if (!dateStr) return "";
      const p = String(dateStr).split("-");
      return p.length === 3 ? p[2] + "/" + p[1] : dateStr;
    }

    function fmtDdMmYyyy(dateStr) {
      if (!dateStr) return "TBA";
      const p = String(dateStr).split("-");
      return p.length === 3 ? p[2] + "/" + p[1] + "/" + p[0] : dateStr;
    }

    function fmtBst(iso) {
      if (!iso) return "Never";
      const ms = Date.parse(iso);
      if (!Number.isFinite(ms)) return String(iso);
      const d = new Date(ms + 6 * 3600 * 1000);
      const y = d.getUTCFullYear();
      const m = String(d.getUTCMonth() + 1).padStart(2, "0");
      const day = String(d.getUTCDate()).padStart(2, "0");
      const h24 = d.getUTCHours();
      const min = String(d.getUTCMinutes()).padStart(2, "0");
      const suf = h24 >= 12 ? "PM" : "AM";
      const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
      return day + "/" + m + "/" + y + " " + h12 + ":" + min + " " + suf + " BST";
    }

    function showToast(msg) {
      const el = document.getElementById("toast");
      el.textContent = msg;
      el.classList.add("show");
      clearTimeout(showToast._t);
      showToast._t = setTimeout(() => el.classList.remove("show"), 3200);
    }

    async function apiFetch(path, opts = {}) {
      const headers = Object.assign({ "Content-Type": "application/json" }, opts.headers || {});
      if (state.adminToken) {
        headers["Authorization"] = "Bearer " + state.adminToken;
      }
      const res = await fetch(path, Object.assign({}, opts, { headers }));
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || ("HTTP " + res.status));
      }
      return data;
    }

    async function loadAll() {
      const [overview, moviesData, notifRes, settingsData] = await Promise.all([
        apiFetch("/api/overview"),
        apiFetch("/api/movies"),
        apiFetch("/api/notifications"),
        apiFetch("/api/settings")
      ]);
      state.overview = overview;
      state.moviesData = moviesData;
      state.notifications = notifRes.notifications || [];
      state.settingsData = settingsData;
      if (!state.draftSettings) {
        state.draftSettings = JSON.parse(JSON.stringify(settingsData.settings));
      }
      updateChrome();
      render();
    }

    function updateChrome() {
      const ov = state.overview;
      const pillHtml = !ov
        ? '<span class="dot"></span> Loading'
        : ov.consecutiveErrors >= 3
          ? '<span class="dot"></span> Error'
          : ov.enabled
            ? '<span class="dot"></span> Active · ' + ov.intervalMinutes + 'm'
            : '<span class="dot"></span> Paused';
      const pillCls = !ov
        ? "pill"
        : ov.consecutiveErrors >= 3
          ? "pill pill-error"
          : ov.enabled
            ? "pill pill-live"
            : "pill pill-paused";

      for (const id of ["sidebar-status-pill", "mobile-status-pill"]) {
        const el = document.getElementById(id);
        if (el) {
          el.className = pillCls;
          el.innerHTML = pillHtml;
        }
      }

      const adminBadge = document.getElementById("admin-badge");
      if (adminBadge) {
        adminBadge.className = state.adminToken ? "pill pill-live" : "pill";
        adminBadge.textContent = state.adminToken ? "Unlocked" : "Locked";
      }

      document.querySelectorAll(".nav-btn").forEach((btn) => {
        btn.classList.toggle("active", btn.dataset.tab === state.tab);
      });
    }

    function renderOverview() {
      const ov = state.overview;
      if (!ov) return '<div class="empty">Loading...</div>';

      const c = ov.counts;
      const branchLabel = ov.preferredBranchIds.length === 0
        ? "All " + c.venues + " branches"
        : ov.preferredBranchIds.length + " selected branch(es)";

      const spotlightHtml = ov.upcomingSpotlight.length === 0
        ? ""
        : '<div class="section-title"><span>Coming Soon Watchlist (' + ov.upcomingSpotlight.length + ')</span></div>' +
          '<div class="spotlight-grid">' +
          ov.upcomingSpotlight.map((m) =>
            '<a class="spot-card" href="' + esc(m.movieUrl) + '" target="_blank" rel="noopener">' +
              (m.posterUrl ? '<img class="spot-poster" src="' + esc(m.posterUrl) + '" alt="" loading="lazy" />' : '<div class="spot-poster"></div>') +
              '<div class="spot-body">' +
                '<div class="spot-title" title="' + esc(m.titleEn) + '">' + esc(m.titleEn) + '</div>' +
                '<div class="spot-date tabular">' + esc(fmtDdMmYyyy(m.releaseDate)) + '</div>' +
              '</div>' +
            '</a>'
          ).join("") +
          '</div>';

      const runsHtml = ov.recentRuns.length === 0
        ? '<div class="empty">No check runs recorded yet.</div>'
        : '<table><thead><tr><th>Status</th><th>Checked At (BST)</th><th>Duration</th><th>Movies</th><th>Bookable Shows</th><th>Alerts</th></tr></thead><tbody>' +
          ov.recentRuns.map((r) => {
            const cls = r.status === "ok" ? "pill-live" : r.status === "error" ? "pill-error" : "pill-paused";
            return '<tr>' +
              '<td><span class="pill ' + cls + '">' + esc(r.status) + '</span></td>' +
              '<td class="tabular">' + esc(fmtBst(r.startedAt)) + '</td>' +
              '<td class="tabular">' + esc(r.durationMs) + ' ms</td>' +
              '<td class="tabular">' + esc(r.moviesCount) + '</td>' +
              '<td class="tabular">' + esc(r.bookableShowsCount) + '</td>' +
              '<td class="tabular">' + esc(r.notificationsSent) + '</td>' +
            '</tr>';
          }).join("") +
          '</tbody></table>';

      return '' +
        '<div class="page-header">' +
          '<div><h1 class="page-title">Monitor Overview</h1><p class="page-desc">Watching ' + esc(branchLabel) + ' · Telegram ' + (ov.telegramConfigured ? 'connected' : 'not configured') + '</p></div>' +
          '<div class="actions">' +
            '<button class="btn" id="btn-refresh">Refresh</button>' +
            '<button class="btn" id="btn-toggle-enable">' + (ov.enabled ? 'Pause' : 'Resume') + '</button>' +
            '<button class="btn btn-primary" id="btn-run-check">Run Live Check</button>' +
          '</div>' +
        '</div>' +
        '<div class="kpi-grid">' +
          '<div class="card"><div class="kpi-label">Monitoring Status</div><div class="kpi-value">' + (ov.enabled ? 'Active' : 'Paused') + '</div><div class="kpi-sub tabular">Every ' + esc(ov.intervalMinutes) + ' min · ' + esc(c.activeSubscribers ?? 0) + ' subscriber(s) · Errors: ' + esc(ov.consecutiveErrors) + '</div></div>' +
          '<div class="card"><div class="kpi-label">Last Successful Check</div><div class="kpi-value tabular" style="font-size:16px;">' + esc(fmtBst(ov.lastSuccessfulCheckAt)) + '</div><div class="kpi-sub">Last alert: ' + esc(fmtBst(ov.lastDetectedUpdateAt)) + '</div></div>' +
          '<div class="card"><div class="kpi-label">Monitored Movies</div><div class="kpi-value tabular">' + esc(c.bookableMovies) + ' <span style="font-size:14px;color:var(--muted);font-weight:400;">bookable</span></div><div class="kpi-sub tabular">' + esc(c.comingSoonMovies) + ' coming soon · ' + esc(c.totalMovies) + ' total</div></div>' +
          '<div class="card"><div class="kpi-label">Available Booking Slots</div><div class="kpi-value tabular">' + esc(c.bookableShows) + '</div><div class="kpi-sub tabular">Out of ' + esc(c.totalShows) + ' published shows</div></div>' +
        '</div>' +
        spotlightHtml +
        '<div class="section-title"><span>Recent Check Runs</span></div>' +
        '<div class="table-wrap">' + runsHtml + '</div>';
    }

    function getDhakaWeek() {
      const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
      const now = Date.now();
      const out = [];
      for (let i = 0; i < 7; i++) {
        const d = new Date(now + 6 * 3600 * 1000 + i * 86400 * 1000);
        const y = d.getUTCFullYear();
        const m = String(d.getUTCMonth() + 1).padStart(2, "0");
        const day = String(d.getUTCDate()).padStart(2, "0");
        out.push({ date: y + "-" + m + "-" + day, label: days[d.getUTCDay()] + " " + day + "/" + m });
      }
      return out;
    }

    function renderMovies() {
      const md = state.moviesData;
      if (!md) return '<div class="empty">Loading...</div>';

      const week = getDhakaWeek();
      const showCountByDate = {};
      for (const m of md.movies) {
        for (const b of m.showsByBranch) {
          if (state.movieFilterBranch !== "all" && b.venueId !== state.movieFilterBranch) continue;
          for (const s of b.shows) {
            if (!s.isBookable) continue;
            showCountByDate[s.showDate] = (showCountByDate[s.showDate] || 0) + 1;
          }
        }
      }

      const q = state.movieSearch.trim().toLowerCase();
      const filtered = md.movies.filter((m) => {
        if (state.movieFilterStatus !== "all" && m.releaseStatus !== state.movieFilterStatus) return false;
        if (q && !m.titleEn.toLowerCase().includes(q)) return false;
        if (state.movieFilterBranch !== "all") {
          const hasBranch = m.showsByBranch.some((b) => b.venueId === state.movieFilterBranch);
          if (!hasBranch) return false;
        }
        if (state.movieFilterDate !== "all") {
          const hasDate = m.showsByBranch.some((b) =>
            (state.movieFilterBranch === "all" || b.venueId === state.movieFilterBranch) &&
            b.shows.some((s) => s.isBookable && s.showDate === state.movieFilterDate)
          );
          if (!hasDate) return false;
        }
        return true;
      });

      const cardsHtml = filtered.length === 0
        ? '<div class="card empty">No movies match your current filters.</div>'
        : '<div class="movie-list">' + filtered.map((m) => {
            const statusPill = m.releaseStatus === "bookable"
              ? '<span class="pill pill-live">Bookable Now</span>'
              : m.releaseStatus === "coming_soon"
                ? '<span class="pill pill-paused">Coming Soon</span>'
                : '<span class="pill">Inactive</span>';

            const priceStr = m.minPriceBdt !== null
              ? (m.minPriceBdt === m.maxPriceBdt ? "BDT " + m.minPriceBdt : "BDT " + m.minPriceBdt + "–" + m.maxPriceBdt)
              : null;

            const branches = (state.movieFilterBranch === "all"
              ? m.showsByBranch
              : m.showsByBranch.filter((b) => b.venueId === state.movieFilterBranch)
            ).map((b) => ({
              ...b,
              shows: state.movieFilterDate === "all" ? b.shows : b.shows.filter((s) => s.showDate === state.movieFilterDate)
            })).filter((b) => b.shows.length > 0);

            const seatMeta = (s) => {
              if (!s.isBookable || s.availableSeats <= 0) return { icon: "🔴", label: "Sold out" };
              const tot = s.totalSeats || 0;
              const lbl = tot > 0 ? (s.availableSeats + "/" + tot) : (s.availableSeats + " left");
              if (s.availableSeats <= 25 || (tot > 0 && s.availableSeats / tot <= 0.25)) return { icon: "🔥", label: lbl };
              if (tot > 0 && s.availableSeats / tot <= 0.5) return { icon: "🟡", label: lbl };
              return { icon: "🟢", label: lbl };
            };

            const branchHtml = branches.map((b) =>
              '<div class="branch-block">' +
                '<div class="branch-name">' + esc(b.shortCode) + ' · ' + esc(b.venueName) + '</div>' +
                '<div class="slot-grid">' +
                  b.shows.map((s) => {
                    const sm = seatMeta(s);
                    return '<a class="slot-chip ' + (s.isBookable ? '' : 'slot-closed') + '" href="' + esc(s.bookingUrl) + '" target="_blank" rel="noopener">' +
                      '<span class="tabular">' + sm.icon + ' ' + esc(fmtDdMm(s.showDate)) + ' · ' + esc(s.time12h) + '</span>' +
                      (s.format !== "2D" ? '<span class="pill pill-brand" style="padding:1px 6px;font-size:10px;">' + esc(s.format) + '</span>' : '') +
                      '<span class="slot-seats tabular">' + esc(sm.label) + '</span>' +
                    '</a>';
                  }).join("") +
                '</div>' +
              '</div>'
            ).join("");

            return '<div class="movie-card">' +
              (m.posterUrl ? '<img class="movie-poster" src="' + esc(m.posterUrl) + '" alt="" loading="lazy" />' : '<div class="movie-poster"></div>') +
              '<div>' +
                '<div class="movie-head">' +
                  '<h2 class="movie-name">' + esc(m.titleEn) + '</h2>' +
                  '<div style="display:flex;gap:8px;align-items:center;">' + statusPill +
                    '<a class="btn btn-sm" href="' + esc(m.movieUrl) + '" target="_blank" rel="noopener">Movie Page ↗</a>' +
                  '</div>' +
                '</div>' +
                '<div class="movie-meta tabular">' +
                  (m.releaseDate ? '<span>Release: ' + esc(fmtDdMmYyyy(m.releaseDate)) + '</span>' : '') +
                  (m.bookableShowsCount > 0 ? '<span>· ' + esc(m.bookableShowsCount) + ' bookable shows</span>' : '') +
                  (m.totalAvailableSeats > 0 ? '<span>· ' + esc(m.totalAvailableSeats) + ' seats open</span>' : '') +
                  (priceStr ? '<span>· ' + esc(priceStr) + '</span>' : '') +
                '</div>' +
                branchHtml +
              '</div>' +
            '</div>';
          }).join("") + '</div>';

      return '' +
        '<div class="page-header"><div><h1 class="page-title">Movies &amp; Showtimes</h1><p class="page-desc">Click any showtime chip to jump directly to seat selection on starcineplex.com</p></div></div>' +
        '<div class="filter-bar">' +
          '<button class="btn btn-sm ' + (state.movieFilterStatus === "bookable" ? "btn-primary" : "") + '" data-mstatus="bookable">Bookable Now</button>' +
          '<button class="btn btn-sm ' + (state.movieFilterStatus === "coming_soon" ? "btn-primary" : "") + '" data-mstatus="coming_soon">Coming Soon</button>' +
          '<button class="btn btn-sm ' + (state.movieFilterStatus === "all" ? "btn-primary" : "") + '" data-mstatus="all">All</button>' +
          '<select class="select" id="movie-branch-filter">' +
            '<option value="all">All Branches</option>' +
            md.venues.map((v) => '<option value="' + esc(v.id) + '" ' + (state.movieFilterBranch === v.id ? "selected" : "") + '>' + esc(v.shortCode) + ' · ' + esc(v.nameEn) + '</option>').join("") +
          '</select>' +
          '<input class="input" id="movie-search" placeholder="Search movie title..." value="' + esc(state.movieSearch) + '" />' +
        '</div>' +
        '<div class="filter-bar" style="margin-bottom:10px;">' +
          '<button class="btn btn-sm ' + (state.movieFilterDate === "all" ? "btn-primary" : "") + '" data-mdate="all">All 7 Days</button>' +
          week.map((w) => {
            const cnt = showCountByDate[w.date] || 0;
            const active = state.movieFilterDate === w.date;
            return '<button class="btn btn-sm ' + (active ? "btn-primary" : "") + '" style="' + (cnt === 0 && !active ? "opacity:0.55;" : "") + '" data-mdate="' + esc(w.date) + '">' + esc(w.label) + (cnt > 0 ? ' (' + cnt + ')' : '') + '</button>';
          }).join("") +
        '</div>' +
        cardsHtml;
    }

    function renderHistory() {
      const list = state.notifications;
      const body = list.length === 0
        ? '<div class="empty">No notifications have been triggered yet. New releases and showtimes will appear here.</div>'
        : '<table><thead><tr><th>Type</th><th>Movie</th><th>Details</th><th>Status</th><th>Time (BST)</th><th>Action</th></tr></thead><tbody>' +
          list.map((n) => {
            const typeCls = n.eventType === "movie_bookable" ? "pill-live" : n.eventType === "new_coming_soon" ? "pill-paused" : "pill-brand";
            const statusCls = n.status === "sent" ? "pill-live" : n.status === "failed" ? "pill-error" : "pill";
            return '<tr>' +
              '<td><span class="pill ' + typeCls + '">' + esc(n.eventType) + '</span></td>' +
              '<td><strong>' + esc(n.movieTitle) + '</strong></td>' +
              '<td style="color:var(--muted);max-width:340px;">' + esc(n.summary) + '</td>' +
              '<td><span class="pill ' + statusCls + '">' + esc(n.status) + '</span></td>' +
              '<td class="tabular">' + esc(fmtBst(n.createdAt)) + '</td>' +
              '<td><a class="btn btn-sm" href="' + esc(n.bookingUrl) + '" target="_blank" rel="noopener">Book ↗</a></td>' +
            '</tr>';
          }).join("") +
          '</tbody></table>';

      return '' +
        '<div class="page-header"><div><h1 class="page-title">Notification History</h1><p class="page-desc">Deduplicated release alerts dispatched to Telegram</p></div></div>' +
        '<div class="table-wrap">' + body + '</div>';
    }

    function renderSettings() {
      const sd = state.settingsData;
      const draft = state.draftSettings;
      if (!sd || !draft) return '<div class="empty">Loading...</div>';

      const venues = sd.venues || [];
      const selected = new Set(draft.preferredBranchIds || []);
      const allSelected = selected.size === 0;

      return '' +
        '<div class="page-header"><div><h1 class="page-title">Settings</h1><p class="page-desc">Control monitoring, branch filters, and Telegram notifications</p></div></div>' +
        '<div class="settings-grid">' +
          '<div class="card">' +
            '<div class="section-title"><span>Admin Authentication</span><span class="pill ' + (state.adminToken ? "pill-live" : "") + '">' + (state.adminToken ? "Unlocked" : "Read-Only Mode") + '</span></div>' +
            '<p style="color:var(--muted);font-size:13px;margin:0 0 12px;">Enter your <code>DASHBOARD_ADMIN_TOKEN</code> to modify settings or trigger live checks.</p>' +
            '<div style="display:flex;flex-wrap:wrap;gap:8px;">' +
              '<input class="input" type="password" id="admin-token-input" placeholder="Paste admin token..." value="' + esc(state.adminToken) + '" />' +
              '<button class="btn btn-primary" id="btn-unlock">Verify &amp; Unlock</button>' +
              (state.adminToken ? '<button class="btn" id="btn-lock">Lock</button>' : '') +
            '</div>' +
          '</div>' +
          '<div class="card">' +
            '<div class="section-title"><span>Monitoring &amp; Telegram</span><span class="pill ' + (sd.telegramConfigured ? "pill-live" : "pill-error") + '">' + (sd.telegramConfigured ? "Telegram Connected" : "Telegram Not Configured") + '</span></div>' +
            '<div class="switch-row">' +
              '<div><strong>Monitoring Enabled</strong><div style="font-size:12px;color:var(--dim);">Pause or resume scheduled checks</div></div>' +
              '<button class="btn btn-sm ' + (draft.enabled ? "btn-primary" : "") + '" id="toggle-enabled">' + (draft.enabled ? "Enabled" : "Paused") + '</button>' +
            '</div>' +
            '<div class="switch-row">' +
              '<div><strong>Check Interval</strong><div style="font-size:12px;color:var(--dim);">1m (Turbo) is the fastest interval on Cloudflare Workers Free</div></div>' +
              '<div style="display:flex;gap:6px;flex-wrap:wrap;">' +
                [1, 2, 3, 5, 10].map((m) => '<button class="btn btn-sm ' + (draft.intervalMinutes === m ? "btn-primary" : "") + '" data-interval="' + m + '">' + (m === 1 ? "1m (Turbo)" : m + "m") + '</button>').join("") +
              '</div>' +
            '</div>' +
            '<div style="margin-top:12px;"><button class="btn btn-sm" id="btn-test-tg">Send Test Telegram Alert</button></div>' +
          '</div>' +
          '<div class="card">' +
            '<div class="section-title"><span>Preferred Cinema Branches</span><button class="btn btn-sm ' + (allSelected ? "btn-primary" : "") + '" id="btn-branch-all">All ' + venues.length + ' Branches</button></div>' +
            '<div class="branch-grid">' +
              venues.map((v) => {
                const isSel = allSelected || selected.has(v.id);
                return '<button class="branch-toggle ' + (isSel ? "selected" : "") + '" data-branch-id="' + esc(v.id) + '">' +
                  '<div><strong>' + esc(v.shortCode) + '</strong><div style="font-size:12px;color:var(--muted);">' + esc(v.nameEn.split(",")[0]) + '</div></div>' +
                  '<span>' + (isSel ? "✓" : "") + '</span>' +
                '</button>';
              }).join("") +
            '</div>' +
          '</div>' +
          '<div class="card">' +
            '<div class="section-title"><span>Notification Preferences</span></div>' +
            '<div class="switch-row"><div><strong>New Showtimes Added</strong><div style="font-size:12px;color:var(--dim);">Alert when a bookable movie adds new slots</div></div><button class="btn btn-sm ' + (draft.notifyNewShowtime ? "btn-primary" : "") + '" data-pref="notifyNewShowtime">' + (draft.notifyNewShowtime ? "On" : "Off") + '</button></div>' +
            '<div class="switch-row"><div><strong>Re-opened Sold-Out Shows</strong><div style="font-size:12px;color:var(--dim);">Alert when previously full shows regain seats</div></div><button class="btn btn-sm ' + (draft.notifyReopened ? "btn-primary" : "") + '" data-pref="notifyReopened">' + (draft.notifyReopened ? "On" : "Off") + '</button></div>' +
            '<div class="switch-row"><div><strong>Coming Soon Announcements</strong><div style="font-size:12px;color:var(--dim);">Alert when new upcoming titles are added</div></div><button class="btn btn-sm ' + (draft.notifyComingSoon ? "btn-primary" : "") + '" data-pref="notifyComingSoon">' + (draft.notifyComingSoon ? "On" : "Off") + '</button></div>' +
          '</div>' +
          (() => {
            const ext = state.settingsData.external || {};
            const extDates = draft.externalAlertDates || [];
            const extSet = new Set(extDates);
            const week14 = getDhakaWeek(14);
            return '<div class="card">' +
              '<div class="section-title"><span>Specific-Day Email &amp; WhatsApp Alerts ($0/mo)</span><span style="font-size:12px;color:var(--dim);">Email: ' + (ext.emailConfigured ? ('Connected (' + esc(ext.emailProvider || 'ready') + ')') : 'Not configured') + ' · WhatsApp: ' + (ext.whatsappConfigured ? 'Connected' : 'Not configured') + '</span></div>' +
              '<div class="switch-row"><div><strong>Email Alerts</strong><div style="font-size:12px;color:var(--dim);">Free Gmail Apps Script, Resend, or Brevo</div></div><button class="btn btn-sm ' + (draft.emailAlertsEnabled !== false ? "btn-primary" : "") + '" data-pref="emailAlertsEnabled">' + (draft.emailAlertsEnabled !== false ? "On" : "Off") + '</button></div>' +
              '<div class="switch-row"><div><strong>WhatsApp Alerts</strong><div style="font-size:12px;color:var(--dim);">Free CallMeBot personal WhatsApp API</div></div><button class="btn btn-sm ' + (draft.whatsappAlertsEnabled !== false ? "btn-primary" : "") + '" data-pref="whatsappAlertsEnabled">' + (draft.whatsappAlertsEnabled !== false ? "On" : "Off") + '</button></div>' +
              '<div style="margin-top:10px;font-size:12px;color:var(--dim);">Select specific days to also send Email &amp; WhatsApp alerts:</div>' +
              '<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:8px;">' +
                week14.map((w) => '<button class="btn btn-sm ' + (extSet.has(w.date) ? "btn-primary" : "") + '" data-ext-date="' + esc(w.date) + '">' + esc(w.label) + '</button>').join("") +
              '</div>' +
              '<div style="display:flex;gap:8px;margin-top:12px;flex-wrap:wrap;">' +
                '<button class="btn btn-sm" id="btn-test-email">Test Email</button>' +
                '<button class="btn btn-sm" id="btn-test-wa">Test WhatsApp</button>' +
              '</div>' +
            '</div>';
          })() +
          '<div style="display:flex;gap:10px;"><button class="btn btn-primary" id="btn-save-settings">Save Changes</button></div>' +
        '</div>';
    }

    function render() {
      const main = document.getElementById("app-main");
      if (state.tab === "overview") main.innerHTML = renderOverview();
      else if (state.tab === "movies") main.innerHTML = renderMovies();
      else if (state.tab === "history") main.innerHTML = renderHistory();
      else if (state.tab === "settings") main.innerHTML = renderSettings();
      bindEvents();
    }

    function bindEvents() {
      const refreshBtn = document.getElementById("btn-refresh");
      if (refreshBtn) refreshBtn.onclick = () => loadAll().then(() => showToast("Refreshed")).catch((e) => showToast(e.message));

      const toggleEnableBtn = document.getElementById("btn-toggle-enable");
      if (toggleEnableBtn) toggleEnableBtn.onclick = async () => {
        try {
          const next = !state.overview.enabled;
          await apiFetch("/api/settings", { method: "PATCH", body: JSON.stringify({ enabled: next }) });
          state.draftSettings = null;
          await loadAll();
          showToast(next ? "Monitoring resumed" : "Monitoring paused");
        } catch (e) { showToast("Error: " + e.message); }
      };

      const runCheckBtn = document.getElementById("btn-run-check");
      if (runCheckBtn) runCheckBtn.onclick = async () => {
        try {
          runCheckBtn.disabled = true;
          runCheckBtn.textContent = "Checking...";
          const res = await apiFetch("/api/check", { method: "POST" });
          await loadAll();
          showToast("Check complete: " + res.result.bookableShowsCount + " bookable shows, " + res.result.notificationsSent + " alerts sent");
        } catch (e) { showToast("Error: " + e.message); }
      };

      document.querySelectorAll("[data-mstatus]").forEach((btn) => {
        btn.onclick = () => { state.movieFilterStatus = btn.dataset.mstatus; render(); };
      });
      document.querySelectorAll("[data-mdate]").forEach((btn) => {
        btn.onclick = () => { state.movieFilterDate = btn.dataset.mdate; render(); };
      });
      const brSel = document.getElementById("movie-branch-filter");
      if (brSel) brSel.onchange = () => { state.movieFilterBranch = brSel.value; render(); };
      const searchIn = document.getElementById("movie-search");
      if (searchIn) searchIn.oninput = () => {
        state.movieSearch = searchIn.value;
        render();
        const next = document.getElementById("movie-search");
        if (next) { next.focus(); next.setSelectionRange(next.value.length, next.value.length); }
      };

      const unlockBtn = document.getElementById("btn-unlock");
      if (unlockBtn) unlockBtn.onclick = async () => {
        const val = document.getElementById("admin-token-input").value.trim();
        state.adminToken = val;
        try {
          await apiFetch("/api/auth/verify", { method: "POST" });
          localStorage.setItem("sc_admin_token", val);
          updateChrome();
          render();
          showToast("Admin unlocked");
        } catch (e) {
          state.adminToken = "";
          localStorage.removeItem("sc_admin_token");
          updateChrome();
          showToast("Invalid token: " + e.message);
        }
      };

      const lockBtn = document.getElementById("btn-lock");
      if (lockBtn) lockBtn.onclick = () => {
        state.adminToken = "";
        localStorage.removeItem("sc_admin_token");
        updateChrome();
        render();
        showToast("Admin locked");
      };

      const togEnabled = document.getElementById("toggle-enabled");
      if (togEnabled) togEnabled.onclick = () => { state.draftSettings.enabled = !state.draftSettings.enabled; render(); };

      document.querySelectorAll("[data-interval]").forEach((btn) => {
        btn.onclick = () => { state.draftSettings.intervalMinutes = Number(btn.dataset.interval); render(); };
      });

      document.querySelectorAll("[data-pref]").forEach((btn) => {
        btn.onclick = () => {
          const k = btn.dataset.pref;
          state.draftSettings[k] = !state.draftSettings[k];
          render();
        };
      });

      const brAll = document.getElementById("btn-branch-all");
      if (brAll) brAll.onclick = () => { state.draftSettings.preferredBranchIds = []; render(); };

      document.querySelectorAll("[data-branch-id]").forEach((btn) => {
        btn.onclick = () => {
          const id = btn.dataset.branchId;
          const venues = state.settingsData.venues || [];
          const curr = state.draftSettings.preferredBranchIds || [];
          let next;
          if (curr.length === 0) {
            next = [id];
          } else {
            const set = new Set(curr);
            if (set.has(id)) set.delete(id); else set.add(id);
            next = (set.size === 0 || set.size >= venues.length) ? [] : Array.from(set);
          }
          state.draftSettings.preferredBranchIds = next;
          render();
        };
      });

      document.querySelectorAll("[data-ext-date]").forEach((btn) => {
        btn.onclick = () => {
          const d = btn.dataset.extDate;
          const set = new Set(state.draftSettings.externalAlertDates || []);
          if (set.has(d)) set.delete(d); else set.add(d);
          state.draftSettings.externalAlertDates = Array.from(set).sort();
          render();
        };
      });

      const saveBtn = document.getElementById("btn-save-settings");
      if (saveBtn) saveBtn.onclick = async () => {
        try {
          await apiFetch("/api/settings", {
            method: "PATCH",
            body: JSON.stringify({
              enabled: state.draftSettings.enabled,
              intervalMinutes: state.draftSettings.intervalMinutes,
              preferredSeatCount: state.draftSettings.preferredSeatCount || 2,
              preferredBranchIds: state.draftSettings.preferredBranchIds,
              notifyComingSoon: state.draftSettings.notifyComingSoon,
              notifyNewShowtime: state.draftSettings.notifyNewShowtime,
              notifyReopened: state.draftSettings.notifyReopened,
              externalAlertDates: state.draftSettings.externalAlertDates || [],
              emailAlertsEnabled: state.draftSettings.emailAlertsEnabled !== false,
              whatsappAlertsEnabled: state.draftSettings.whatsappAlertsEnabled !== false
            })
          });
          state.draftSettings = null;
          await loadAll();
          showToast("Settings saved");
        } catch (e) { showToast("Save failed: " + e.message); }
      };

      const testTgBtn = document.getElementById("btn-test-tg");
      if (testTgBtn) testTgBtn.onclick = async () => {
        try {
          await apiFetch("/api/telegram/test", { method: "POST" });
          showToast("Test Telegram message sent!");
        } catch (e) { showToast("Error: " + e.message); }
      };

      const testEmailBtn = document.getElementById("btn-test-email");
      if (testEmailBtn) testEmailBtn.onclick = async () => {
        try {
          await apiFetch("/api/external/test", { method: "POST", body: JSON.stringify({ channel: "email" }) });
          showToast("Test email sent!");
        } catch (e) { showToast("Email error: " + e.message); }
      };

      const testWaBtn = document.getElementById("btn-test-wa");
      if (testWaBtn) testWaBtn.onclick = async () => {
        try {
          await apiFetch("/api/external/test", { method: "POST", body: JSON.stringify({ channel: "whatsapp" }) });
          showToast("Test WhatsApp sent!");
        } catch (e) { showToast("WhatsApp error: " + e.message); }
      };
    }

    document.querySelectorAll(".nav-btn").forEach((btn) => {
      btn.onclick = () => {
        state.tab = btn.dataset.tab;
        updateChrome();
        render();
      };
    });

    loadAll().catch((e) => {
      document.getElementById("app-main").innerHTML = '<div class="card empty">Failed to load dashboard: ' + esc(e.message) + '</div>';
    });

    setInterval(() => {
      if (!document.hidden && (state.tab === "overview" || state.tab === "movies" || state.tab === "history")) {
        loadAll().catch(() => {});
      }
    }, 60000);
  </script>
</body>
</html>`;
}
