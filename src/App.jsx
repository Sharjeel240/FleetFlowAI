import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Activity,
  AlertTriangle,
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  Check,
  Clock3,
  Command,
  Download,
  Gauge,
  MapPin,
  Menu,
  RotateCcw,
  Truck,
  Zap,
} from "lucide-react";
import {
  Area,
  AreaChart,
  CartesianGrid,
  Cell,
  Line,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Circle, MapContainer, TileLayer, Tooltip as MapTooltip, useMap, ZoomControl } from "react-leaflet";

const COLORS = ["#5d6ef5", "#9d71f5", "#33b6c8", "#f6a84b", "#f26e85", "#64c49a"];
const API = "/api";

async function request(path, options = {}) {
  const response = await fetch(`${API}${path}`, {
    headers: { "Content-Type": "application/json" },
    ...options,
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "The request could not be completed.");
  return data;
}

function formatNumber(value) {
  return new Intl.NumberFormat("en-IN").format(value ?? 0);
}

function percent(value) {
  return `${Math.round(value ?? 0)}%`;
}

function App() {
  const [dashboard, setDashboard] = useState(null);
  const [selected, setSelected] = useState([]);
  const [fleetDraft, setFleetDraft] = useState(null);
  const [simulation, setSimulation] = useState(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [activeNav, setActiveNav] = useState("Overview");
  const [mobileMenu, setMobileMenu] = useState(false);
  const [historyWindow, setHistoryWindow] = useState(12);

  const refresh = useCallback(async () => {
    const data = await request("/dashboard");
    setDashboard(data);
    setFleetDraft(data.available_vehicles);
    setSelected((previous) =>
      previous.length ? previous.filter((id) => data.zones.some((zone) => zone.id === id)) : [],
    );
    return data;
  }, []);

  useEffect(() => {
    refresh().catch((reason) => setError(reason.message));
  }, [refresh]);

  const zones = dashboard?.zones ?? [];
  const metrics = dashboard?.metrics ?? {};
  const historicalData = useMemo(() => {
    if (!zones.length) return [];
    const historyLength = zones[0].history.length;
    const startIndex = Math.max(0, historyLength - historyWindow);
    const history = zones[0].history.slice(startIndex).map((_, windowIndex) => {
      const index = startIndex + windowIndex;
      const historicalOrders = zones.reduce((sum, zone) => sum + zone.history[index], 0);
      return {
        period: `T-${historyLength - index}`,
        orders: historicalOrders,
        forecast: index === historyLength - 1 ? historicalOrders : null,
      };
    });
    return [
      ...history,
      { period: "Next hour", orders: null, forecast: metrics.forecast_orders ?? 0 },
    ];
  }, [dashboard, historyWindow, metrics.forecast_orders, zones]);
  const vehicleData = useMemo(
    () =>
      zones.map((zone, index) => ({
        name: zone.name,
        value: dashboard?.recommended_allocation?.[zone.id] ?? zone.vehicles,
        color: COLORS[index % COLORS.length],
      })),
    [dashboard, zones],
  );

  async function simulateSurge() {
    if (!selected.length) {
      setError("Select at least one zone to simulate a demand surge.");
      return;
    }
    setBusy("simulate");
    setError("");
    setNotice("");
    try {
      const result = await request("/simulate", {
        method: "POST",
        body: JSON.stringify({ zone_ids: selected }),
      });
      setDashboard(result.dashboard);
      setFleetDraft(result.dashboard.available_vehicles);
      setSimulation(result);
      setNotice(`Demand surge applied to ${result.selected_zones.length} zone${result.selected_zones.length === 1 ? "" : "s"}.`);
    } catch (reason) {
      setError(reason.message);
    } finally {
      setBusy("");
    }
  }

  async function resetSimulation() {
    setBusy("reset");
    setError("");
    setNotice("");
    try {
      const data = await request("/reset", { method: "POST" });
      setDashboard(data);
      setFleetDraft(data.available_vehicles);
      setSimulation(null);
      setNotice("Simulation reset. Showing baseline demand and fleet.");
    } catch (reason) {
      setError(reason.message);
    } finally {
      setBusy("");
    }
  }

  async function updateFleet() {
    setBusy("fleet");
    setError("");
    setNotice("");
    try {
      const data = await request("/fleet", {
        method: "PUT",
        body: JSON.stringify({ vehicles: Number(fleetDraft) }),
      });
      setDashboard(data);
      setFleetDraft(data.available_vehicles);
      setSimulation(null);
      setNotice(`Dispatch plan recalculated with ${data.available_vehicles} available vehicles.`);
    } catch (reason) {
      setError(reason.message);
    } finally {
      setBusy("");
    }
  }

  function toggleZone(id) {
    setSelected((current) =>
      current.includes(id) ? current.filter((item) => item !== id) : [...current, id],
    );
  }

  function navigate(label, target) {
    setActiveNav(label);
    setMobileMenu(false);
    document.getElementById(target)?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  const navItems = [
    { label: "Overview", target: "overview", icon: Gauge },
    { label: "Demand zones", target: "zones", icon: MapPin },
    { label: "Fleet allocation", target: "allocation", icon: Truck },
    { label: "Alerts", target: "alerts", icon: AlertTriangle },
  ];

  if (!dashboard) {
    return (
      <div className="loading-screen">
        <div className="loading-mark"><Command size={24} /></div>
        <span>Connecting to FleetFlow dispatch...</span>
        {error && <p className="error-banner">{error} Start the Flask API, then refresh.</p>}
        {error && <button className="button button-outline" onClick={() => {
          setError("");
          refresh().catch((reason) => setError(reason.message));
        }}>Retry connection</button>}
      </div>
    );
  }

  const maxFleet = zones.reduce((sum, zone) => sum + zone.vehicles, 0);
  const criticalCount = dashboard.alerts.filter((alert) => alert.severity === "Critical").length;
  const warningCount = dashboard.alerts.filter((alert) => alert.severity === "Warning").length;
  const hour = new Date().getHours();
  const greeting = hour < 12 ? "morning" : hour < 17 ? "afternoon" : "evening";
  const recentOrders = zones.reduce(
    (sum, zone) => sum + zone.history.slice(-4).reduce((total, count) => total + count, 0) / 4,
    0,
  );
  const previousOrders = zones.reduce(
    (sum, zone) =>
      sum + zone.history.slice(-8, -4).reduce((total, count) => total + count, 0) / 4,
    0,
  );
  const demandTrend = previousOrders
    ? Math.round(((recentOrders - previousOrders) / previousOrders) * 100)
    : 0;

  return (
    <div className="app-shell">
      {mobileMenu && <button className="mobile-scrim" aria-label="Close menu" onClick={() => setMobileMenu(false)} />}
      <aside className={`sidebar ${mobileMenu ? "sidebar-open" : ""}`}>
        <div className="brand">
          <div className="brand-icon"><Command size={21} strokeWidth={2.5} /></div>
          <div><strong>fleetflow<span>ai</span></strong><small>DELIVERY INTELLIGENCE</small></div>
        </div>
        <div className="workspace-switch">
          <div className="workspace-avatar">H</div>
          <div><strong>Hyderabad Ops</strong><small>Workspace</small></div>
        </div>
        <span className="nav-caption">WORKSPACE</span>
        <nav className="side-nav">
          {navItems.map(({ label, target, icon: Icon }) => (
            <button key={label} className={activeNav === label ? "nav-item active" : "nav-item"} onClick={() => navigate(label, target)}>
              <Icon size={17} /><span>{label}</span>
            </button>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <div className="profile">
            <div className="profile-avatar">AS</div>
            <div><strong>Arjun Sharma</strong><small>Operations lead</small></div>
          </div>
          <div className="sidebar-foot">FleetFlow AI <span>v1.0.0</span></div>
        </div>
      </aside>

      <main className="main-content" id="overview">
        <header className="topbar">
          <button className="mobile-menu-button" onClick={() => setMobileMenu(true)} aria-label="Open menu"><Menu size={21} /></button>
          <div className="breadcrumb"><span>Workspace</span><span className="crumb-slash">/</span><strong>{activeNav}</strong></div>
          <div className="topbar-actions">
            <div className="live-indicator"><span className="demo-dot" /> DEMO MODE</div>
            <span className="topbar-divider" />
            <span className="date-label">{new Date().toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" })}</span>
            <div className="topbar-avatar">AS</div>
          </div>
        </header>

        <div className="page-content">
          <section className="page-heading">
            <div>
              <div className="eyebrow"><span className="eyebrow-line" /> {new Date().toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long" }).toUpperCase()} · OPERATIONS CENTER</div>
              <h1>Good {greeting}, Arjun <span className="wave">✦</span></h1>
            </div>
            <div className="heading-actions">
              <button className="button button-outline" onClick={() => window.print()}><Download size={15} /> Export report</button>
              <button className="button button-primary" onClick={() => navigate("Demand zones", "zones")}><MapPin size={15} /> View zone map</button>
            </div>
          </section>

          {(error || notice) && (
            <div className={error ? "notice-banner notice-error" : "notice-banner"}>
              {error ? <AlertTriangle size={16} /> : <Check size={16} />}{error || notice}
              <button onClick={() => { setError(""); setNotice(""); }} aria-label="Dismiss">×</button>
            </div>
          )}

          <section className="kpi-grid" aria-label="Network summary">
            <MetricCard title="Active vehicles" value={formatNumber(metrics.active_vehicles)} icon={Truck} color="blue" trend="FLEET" caption={`${dashboard.available_vehicles} available in demo fleet`} />
            <MetricCard title="Incoming orders" value={formatNumber(metrics.total_orders)} icon={Activity} color="purple" trend={simulation ? "SURGE" : "SAMPLE"} caption="orders in current snapshot" />
            <MetricCard title="Overloaded zones" value={String(metrics.overloaded_zones).padStart(2, "0")} icon={AlertTriangle} color="orange" trend={metrics.overloaded_zones ? "ACTION" : "CLEAR"} caption={metrics.overloaded_zones ? "need attention" : "all zones covered"} trendDown={metrics.overloaded_zones > 0} />
            <MetricCard title="Next-hour demand" value={formatNumber(metrics.forecast_orders)} icon={Zap} color="teal" trend="RULE" caption="history + current snapshot" />
          </section>

          <section className="simulation-panel">
            <div className="sim-icon"><Zap size={19} fill="currentColor" /></div>
            <div className="sim-copy">
              <div className="sim-title-line"><h2>Emergency surge simulation</h2><span className="sim-tag">WHAT-IF</span></div>
              <p>Stress-test your network with a 3× order spike in the selected zones.</p>
            </div>
            <div className="sim-controls">
              <button className="button button-surge" onClick={simulateSurge} disabled={busy !== "" || selected.length === 0}>
                <Zap size={15} /> {busy === "simulate" ? "Simulating..." : "Simulate 3x Demand"}
              </button>
              <button className="button button-reset" onClick={resetSimulation} disabled={busy !== ""}><RotateCcw size={15} /> Reset simulation</button>
            </div>
            {simulation && (
              <div className="simulation-results">
                <span><strong>{simulation.before.overloaded_zones}</strong> → <strong>{simulation.after.overloaded_zones}</strong> overloaded</span>
                <span><strong>{simulation.before.utilization}%</strong> → <strong>{simulation.after.utilization}%</strong> capacity utilized</span>
                <span>Estimated delay change <strong>{simulation.improvement.estimated_delay_minutes > 0 ? "−" : "+"}{Math.abs(simulation.improvement.estimated_delay_minutes)} min</strong></span>
              </div>
            )}
          </section>

          <section className="chart-grid">
            <article className="panel demand-panel">
              <PanelHeading title="Demand overview" subtitle="Historical orders across all service zones" action={<select className="period-select" aria-label="Demand history range" value={historyWindow} onChange={(event) => setHistoryWindow(Number(event.target.value))}><option value={12}>Last 12 hours</option><option value={6}>Last 6 hours</option><option value={3}>Last 3 hours</option></select>} />
              <div className="chart-legend"><span><i className="legend-dot blue-dot" /> Historical orders</span><span><i className="legend-dot purple-dot" /> Rule-based forecast</span></div>
              <div className="demand-chart">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={historicalData} margin={{ top: 10, right: 12, bottom: 0, left: -20 }}>
                    <defs>
                      <linearGradient id="demandFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#6676f6" stopOpacity={0.17} /><stop offset="95%" stopColor="#6676f6" stopOpacity={0} /></linearGradient>
                    </defs>
                    <CartesianGrid stroke="#eef0f6" vertical={false} />
                    <XAxis dataKey="period" axisLine={false} tickLine={false} tick={{ fill: "#9299aa", fontSize: 11 }} interval={2} />
                    <YAxis axisLine={false} tickLine={false} tick={{ fill: "#9299aa", fontSize: 11 }} />
                    <Tooltip contentStyle={{ border: "1px solid #e8eaf1", borderRadius: 10, fontSize: 12, boxShadow: "0 8px 24px #17203312" }} />
                    <Area type="monotone" dataKey="orders" stroke="#6474f4" strokeWidth={2.5} fill="url(#demandFill)" activeDot={{ r: 4, fill: "#6474f4" }} />
                    <Line type="monotone" dataKey="forecast" stroke="#a27be9" strokeWidth={2} strokeDasharray="5 4" connectNulls dot={false} activeDot={{ r: 4 }} />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
              <div className="forecast-strip"><span className="forecast-spark"><Zap size={13} /></span><span>Rule-based next-hour forecast</span><strong>{formatNumber(metrics.forecast_orders)} orders</strong><span className="forecast-method">recent trend</span></div>
            </article>

            <article className="panel fleet-panel" id="allocation">
              <PanelHeading title="Fleet allocation" subtitle="Recommended vehicles by zone" action={<button className="panel-action panel-action-button" onClick={() => navigate("Fleet allocation", "allocation")}>Dispatch plan</button>} />
              <div className="fleet-chart-wrap">
                <div className="donut-wrap">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie data={vehicleData} dataKey="value" nameKey="name" innerRadius={57} outerRadius={78} paddingAngle={3} stroke="none">
                        {vehicleData.map((item) => <Cell key={item.name} fill={item.color} />)}
                      </Pie>
                      <Tooltip formatter={(value) => [`${value} vehicles`, "Recommended"]} />
                    </PieChart>
                  </ResponsiveContainer>
                  <div className="donut-center"><strong>{formatNumber(metrics.active_vehicles)}</strong><span>vehicles</span></div>
                </div>
                <div className="fleet-legend">
                  {zones.slice(0, 5).map((zone, index) => (
                    <div className="fleet-legend-row" key={zone.id}><i style={{ background: COLORS[index % COLORS.length] }} /><span>{zone.name}</span><strong>{dashboard.recommended_allocation[zone.id] ?? 0}</strong></div>
                  ))}
                  {zones.length > 5 && <div className="fleet-legend-row"><i style={{ background: COLORS[5] }} /><span>{zones[5].name}</span><strong>{dashboard.recommended_allocation[zones[5].id] ?? 0}</strong></div>}
                </div>
              </div>
              <div className="utilization-block">
                <div className="utilization-label"><span>Resource utilization</span><strong>{percent(metrics.utilization)}</strong></div>
                <div className="progress-track"><span style={{ width: `${Math.min(100, metrics.utilization)}%` }} /></div>
                <div className="utilization-foot"><span>Capacity: {formatNumber(metrics.capacity)} orders/hr</span><span>{metrics.served_orders} orders coverable</span></div>
              </div>
            </article>
          </section>

          <section className="lower-grid">
            <article className="panel zones-panel" id="zones">
              <PanelHeading title="Zone demand & coverage" subtitle="Choose zones to include in a surge simulation" action={<span className="zone-count"><span /> {zones.length} active zones</span>} />
              <div className="table-scroll">
                <table>
                  <thead><tr><th className="select-col"><span className="sr-only">Select</span></th><th>DELIVERY ZONE</th><th>ORDERS</th><th>1H FORECAST</th><th>VEHICLES REC / NOW</th><th>CAPACITY</th><th>STATUS</th></tr></thead>
                  <tbody>
                    {zones.map((zone, index) => {
                      const recommended = dashboard.recommended_allocation[zone.id] ?? 0;
                      const zoneCapacity = recommended * zone.capacity;
                      const shortage = zone.orders > zoneCapacity;
                      const ratio = zoneCapacity
                        ? zone.orders / zoneCapacity
                        : zone.orders > 0
                          ? null
                          : 0;
                      return (
                        <tr key={zone.id} className={shortage ? "row-overloaded" : ""}>
                          <td className="select-col"><button className={`zone-select ${selected.includes(zone.id) ? "checked" : ""}`} onClick={() => toggleZone(zone.id)} aria-label={`Select ${zone.name} for simulation`}>{selected.includes(zone.id) && <Check size={12} />}</button></td>
                          <td><div className="zone-name-cell"><span className="zone-color" style={{ background: COLORS[index % COLORS.length] }} /><strong>{zone.name}</strong></div></td>
                          <td><strong className={shortage ? "number-danger" : ""}>{formatNumber(zone.orders)}</strong></td>
                          <td><span className="forecast-value">{formatNumber(zone.forecast)}</span></td>
                          <td><span>{recommended} <small className="vehicle-current">/ {dashboard.current_allocation[zone.id] ?? 0}</small></span></td>
                          <td><div className="coverage-cell"><div className="mini-track"><i className={shortage ? "coverage-low" : ""} style={{ width: `${ratio === null ? 100 : Math.min(100, ratio * 100)}%` }} /></div><small>{ratio === null ? "No capacity" : `${Math.round(ratio * 100)}%`}</small></div></td>
                          <td><StatusBadge severity={shortage ? "Critical" : ratio < 0.55 ? "Normal" : "Warning"} label={shortage ? "Overloaded" : ratio < 0.55 ? "Available" : "Busy"} /></td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <div className="table-footer"><span>{selected.length} zones selected for simulation</span><button onClick={() => setSelected(selected.length === zones.length ? [] : zones.map((zone) => zone.id))}>{selected.length === zones.length ? "Clear selection" : "Select all zones"}</button></div>
            </article>

            <aside className="side-panels">
              <article className="panel map-panel">
                <PanelHeading title="Zone map" subtitle="Hyderabad, Telangana · sample zones" action={<span className="map-live"><span /> DEMO</span>} />
                <div className="map-container">
                  <MapContainer center={[17.433, 78.44]} zoom={9} zoomSnap={0.5} scrollWheelZoom zoomControl={false}>
                    <FitZoneBounds zones={zones} />
                    <ZoomControl position="topright" />
                    <TileLayer attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" />
                    {zones.map((zone, index) => {
                      const overloaded = zone.orders > (dashboard.recommended_allocation[zone.id] ?? 0) * zone.capacity;
                      return (
                        <Circle key={zone.id} center={[zone.lat, zone.lng]} radius={Math.max(700, Math.min(1800, zone.orders * 18))} pathOptions={{ color: overloaded ? "#ef6d77" : COLORS[index % COLORS.length], fillColor: overloaded ? "#ef6d77" : COLORS[index % COLORS.length], fillOpacity: 0.34, weight: 1.5 }}>
                          <MapTooltip direction="top">{zone.name} · {zone.orders} orders · {dashboard.recommended_allocation[zone.id] ?? 0} recommended vehicles</MapTooltip>
                        </Circle>
                      );
                    })}
                  </MapContainer>
                  <div className="map-key"><span><i className="key-blue" /> Normal</span><span><i className="key-red" /> Overloaded</span></div>
                </div>
                <div className="map-footer"><MapPin size={14} /><span>Showing {zones.length} delivery zones</span><a href="https://www.google.com/maps/search/?api=1&query=17.433%2C78.44" target="_blank" rel="noreferrer">Google Maps</a><strong>{criticalCount} critical</strong></div>
              </article>

              <article className="panel allocation-panel">
                <PanelHeading title="Smart reallocation" subtitle="Capacity-aware vehicle balancing" action={<span className="ai-chip"><Zap size={11} /> SMART PLAN</span>} />
                <div className="movement-list">
                  {dashboard.movements.length ? dashboard.movements.slice(0, 3).map((movement, index) => (
                    <div className="movement" key={`${movement.from_zone}-${movement.to_zone}-${index}`}>
                      <div className="movement-count">{movement.vehicles}<small>veh</small></div>
                      <div className="movement-route"><strong>{movement.from_zone}</strong><ArrowRight size={14} /><strong>{movement.to_zone}</strong><p>{movement.reason}</p></div>
                    </div>
                  )) : dashboard.available_vehicles === 0 ? <div className="balanced-state no-vehicles-state"><span><AlertTriangle size={17} /></span><div><strong>No vehicles available</strong><p>Increase the available fleet to cover demand.</p></div></div> : <div className="balanced-state"><span><Check size={17} /></span><div><strong>Fleet is balanced</strong><p>No vehicle transfers recommended at current demand.</p></div></div>}
                </div>
                <div className="fleet-control">
                  <div className="fleet-control-label"><span>Available fleet</span><strong>{fleetDraft ?? metrics.active_vehicles} <small>/ {maxFleet}</small></strong></div>
                  <input aria-label="Available vehicles" type="range" min="0" max={maxFleet} value={fleetDraft ?? metrics.active_vehicles} onChange={(event) => setFleetDraft(Number(event.target.value))} />
                  <div className="fleet-control-bottom"><span>Set fleet availability to recalculate plan</span><button onClick={updateFleet} disabled={busy !== "" || fleetDraft === dashboard.available_vehicles}>{busy === "fleet" ? "Saving..." : "Apply"}</button></div>
                </div>
              </article>
            </aside>
          </section>

          <section className="bottom-grid" id="alerts">
            <article className="panel alerts-panel">
              <PanelHeading title="Operations alerts" subtitle="Rule-based signals from sample delivery data" action={<span className="alerts-counter">{criticalCount + warningCount} active</span>} />
              <div className="alerts-list">
                {dashboard.alerts.slice(0, 4).map((alert, index) => (
                  <div className="alert-row" key={`${alert.title}-${index}`}>
                    <div className={`alert-icon alert-${alert.severity.toLowerCase()}`}><AlertTriangle size={15} /></div>
                    <div className="alert-copy"><strong>{alert.title}</strong><span>{alert.detail}</span></div>
                    <StatusBadge severity={alert.severity} />
                    <span className="alert-time"><Clock3 size={12} /> now</span>
                  </div>
                ))}
              </div>
            </article>
            <article className="panel history-panel">
              <PanelHeading title="Demand signal" subtitle="Order trend · all Hyderabad zones" action={<span className="signal-period">12H</span>} />
              <div className="history-chart">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={historicalData} margin={{ top: 6, right: 4, bottom: 0, left: -30 }}>
                    <defs><linearGradient id="signalFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#9b75f4" stopOpacity={0.2} /><stop offset="100%" stopColor="#9b75f4" stopOpacity={0.01} /></linearGradient></defs>
                    <XAxis dataKey="period" hide /><YAxis hide /><Tooltip contentStyle={{ border: "1px solid #e8eaf1", borderRadius: 8, fontSize: 11 }} />
                    <Area type="monotone" dataKey="orders" stroke="#9873ef" strokeWidth={2} fill="url(#signalFill)" />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
              <div className="history-summary"><span>Demand velocity</span><strong>{demandTrend >= 0 ? <ArrowUpRight size={15} /> : <ArrowDownRight size={15} />}{demandTrend > 0 ? "+" : ""}{demandTrend}%</strong><small>vs. previous 4h</small></div>
            </article>
          </section>

          <footer className="page-footer"><span>FleetFlow AI <b>·</b> Demand intelligence for modern logistics</span><span><span className="status-dot" /> Sample data · calculations run locally</span></footer>
        </div>
      </main>
    </div>
  );
}

function MetricCard({ title, value, icon: Icon, color, trend, caption, trendDown }) {
  return (
    <article className="metric-card">
      <div className="metric-top"><span>{title}</span><div className={`metric-icon metric-${color}`}><Icon size={17} /></div></div>
      <div className="metric-value">{value}</div>
      <div className="metric-bottom"><span className={`metric-trend ${trendDown ? "trend-warn" : ""}`}>{trend?.endsWith("%") && (trendDown ? <ArrowDownRight size={13} /> : <ArrowUpRight size={13} />)}{trend}</span><span>{caption}</span></div>
      <div className={`metric-decoration decoration-${color}`} />
    </article>
  );
}

function PanelHeading({ title, subtitle, action }) {
  return (
    <div className="panel-heading">
      <div><h2>{title}</h2><p>{subtitle}</p></div>
      {action}
    </div>
  );
}

function StatusBadge({ severity, label }) {
  return <span className={`status-badge badge-${severity.toLowerCase()}`}><i />{label || severity}</span>;
}

function FitZoneBounds({ zones }) {
  const map = useMap();

  useEffect(() => {
    if (zones.length) {
      map.fitBounds(
        zones.map((zone) => [zone.lat, zone.lng]),
        { padding: [18, 18], maxZoom: 10 },
      );
    }
  }, [map, zones]);

  return null;
}

export default App;
