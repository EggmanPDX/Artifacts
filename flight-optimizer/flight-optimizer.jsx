import { useState, useRef } from "react";

const MODULE_DEFS = {
  dates: {
    label: "Optimal Date Scanner",
    emoji: "📅",
    needsSearch: true,
    buildPrompt: (p) => `You are a flight research expert. Analyze the most economical departure and return dates within a ±${p.flexibility} day window around ${p.targetDate} for the route ${p.origin} → ${p.destination} (${p.tripType}). Compare date combinations and provide the top 3 best options with detailed reasoning. Include day-of-week pricing patterns for this route and specific % or $ savings estimates. Be concrete — no vague advice.`
  },
  hidden: {
    label: "Hidden Flight Finder",
    emoji: "🔍",
    needsSearch: true,
    buildPrompt: (p) => `You are a flight research expert. List all flight options from ${p.origin} to ${p.destination} around ${p.targetDate}, including low-cost airlines, regional carriers, and lesser-known connections. Budget: $${p.budget || "flexible"}. Sort findings by total real price (not base fare). Flag any carriers or routing options most travelers overlook. Note codeshare vs. operated-by discrepancies that affect price.`
  },
  routes: {
    label: "Route Optimizer",
    emoji: "🗺️",
    needsSearch: true,
    buildPrompt: (p) => `You are a flight routing expert. Design 3–5 alternative routes with 1–2 layovers from ${p.origin} to ${p.destination} for under $${p.budget || "flexible budget"}, targeting layovers under ${p.maxLayover} hours. For each route include: full airport path, estimated price, layover city/duration, transit visa requirements if international, any high-fee transit airports to avoid, and practical tradeoffs vs. direct. Target date: ${p.targetDate}.`
  },
  fees: {
    label: "Fee Breakdown",
    emoji: "💸",
    needsSearch: false,
    buildPrompt: (p) => `You are an airline fee expert. Break down ALL additional charges for flights on ${p.airlines || "major US carriers"} for the route ${p.origin} → ${p.destination}: checked bags, carry-on (LCC), seat selection, priority boarding, flight changes, cancellations, same-day standby, wifi, meals. For each charge, state the current fee range AND at least one legal strategy to avoid or minimize it (status benefits, credit card perks, booking class, timing). Be specific — current 2024–2025 policies only.`
  },
  email: {
    label: "Price Negotiation Email",
    emoji: "✉️",
    needsSearch: false,
    buildPrompt: (p) => `You are a professional writer specializing in airline negotiations. Draft two versions of a professional email requesting a price match or discount for the route ${p.origin} → ${p.destination} on ${p.airlines || "the airline"}. Version 1: for loyalty status holders. Version 2: for general travelers. Each email should be under 200 words, direct (not groveling), reference the airline's own policies, include a specific ask with a deadline, and mention loyalty history or competitive pricing found. Target travel date: ${p.targetDate}.`
  },
  flexibility: {
    label: "Cancellation Risk Audit",
    emoji: "⚖️",
    needsSearch: true,
    buildPrompt: (p) => `You are a travel risk analyst. Compare the current change, cancellation, and refund policies for likely carriers on the route ${p.origin} → ${p.destination} (${p.airlines || "major carriers"}). For each: change fee before/after 24hr, cancellation refund eligibility, credit vs. cash refund rules, travel credit expiration, and any hidden clauses. Rank options by financial risk if plans change. Flag the single most important hidden clause in each carrier's current policy. Travel date: ${p.targetDate}.`
  },
  hidden_city: {
    label: "Hidden City Strategy",
    emoji: "🗝️",
    needsSearch: false,
    buildPrompt: (p) => `You are an expert in advanced flight booking strategies. Evaluate whether hidden city ticketing (skiplagging) is viable for travel from ${p.origin} to ${p.destination} with a budget of $${p.budget || "flexible"}. Cover: (1) how it works mechanically, (2) which hub cities create likely hidden city opportunities for this route, (3) specific risks including checked bag policy, airline account consequences, weather disruption exposure, and return trip complications, (4) which carriers actively enforce vs. tolerate it, (5) exact conditions when the tradeoff IS worth it vs. not, (6) recommended tools with honest capability assessment. Be direct about real risk levels.`
  }
};

const MODULES_ORDER = ["dates","hidden","routes","fees","email","flexibility","hidden_city"];

export default function FlightOptimizer() {
  const [dark, setDark] = useState(false);
  const [origin, setOrigin] = useState("");
  const [destination, setDestination] = useState("");
  const [targetDate, setTargetDate] = useState("");
  const [flexibility, setFlexibility] = useState("3");
  const [budget, setBudget] = useState("");
  const [maxLayover, setMaxLayover] = useState("4");
  const [airlines, setAirlines] = useState("");
  const [tripType, setTripType] = useState("roundtrip");
  const [activeModules, setActiveModules] = useState(new Set(["dates","hidden","routes"]));
  const [results, setResults] = useState({});
  const [statuses, setStatuses] = useState({});
  const [globalStatus, setGlobalStatus] = useState("ready");
  const [isRunning, setIsRunning] = useState(false);
  const allResultsRef = useRef({});

  const toggleModule = (key) => {
    setActiveModules(prev => {
      const next = new Set(prev);
      next.has(key) ? next.delete(key) : next.add(key);
      return next;
    });
  };

  const params = { origin: origin.toUpperCase() || "ORIGIN", destination: destination.toUpperCase() || "DEST", targetDate: targetDate || "your target date", flexibility, budget, maxLayover, airlines, tripType };

  const runAnalysis = async () => {
    if (isRunning || activeModules.size === 0) return;
    setIsRunning(true);
    setGlobalStatus("running");
    setResults({});
    setStatuses({});
    allResultsRef.current = {};

    const mods = MODULES_ORDER.filter(k => activeModules.has(k));

    for (const modKey of mods) {
      await runModule(modKey);
    }

    setGlobalStatus("done");
    setIsRunning(false);
  };

  const runModule = async (modKey) => {
    const mod = MODULE_DEFS[modKey];
    setStatuses(p => ({ ...p, [modKey]: "running" }));
    setResults(p => ({ ...p, [modKey]: "" }));

    try {
      const tools = mod.needsSearch
        ? [{ type: "web_search_20250305", name: "web_search" }]
        : undefined;

      const body = {
        model: "claude-sonnet-4-6",
        max_tokens: 1000,
        stream: true,
        messages: [{ role: "user", content: mod.buildPrompt(params) }],
        ...(tools ? { tools } : {})
      };

      const resp = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body)
      });

      if (!resp.ok) {
        const err = await resp.json().catch(() => ({}));
        setResults(p => ({ ...p, [modKey]: `Error: ${err.error?.message || resp.status}` }));
        setStatuses(p => ({ ...p, [modKey]: "error" }));
        return;
      }

      const reader = resp.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let fullText = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop();

        for (const line of lines) {
          if (!line.startsWith("data: ")) continue;
          const raw = line.slice(6).trim();
          if (raw === "[DONE]") continue;
          try {
            const evt = JSON.parse(raw);
            if (evt.type === "content_block_delta" && evt.delta?.type === "text_delta") {
              fullText += evt.delta.text;
              setResults(p => ({ ...p, [modKey]: fullText }));
            }
          } catch {}
        }
      }

      allResultsRef.current[modKey] = fullText;
      setStatuses(p => ({ ...p, [modKey]: "done" }));

    } catch (e) {
      setResults(p => ({ ...p, [modKey]: `Network error: ${e.message}` }));
      setStatuses(p => ({ ...p, [modKey]: "error" }));
    }
  };

  const copyAll = () => {
    const text = MODULES_ORDER
      .filter(k => allResultsRef.current[k])
      .map(k => `=== ${MODULE_DEFS[k].label} ===\n\n${allResultsRef.current[k]}`)
      .join("\n\n---\n\n");
    if (!text) return;
    navigator.clipboard.writeText(text);
  };

  // ── Styles ──────────────────────────────────────────────────────
  const c = {
    bg: dark ? "#0a0a0b" : "#fbf9f8",
    gutter: dark ? "#141416" : "#f0ede9",
    card: dark ? "#1c1c1f" : "#ffffff",
    cardAlt: dark ? "#222226" : "#f4f1ee",
    text: dark ? "#f2f0ee" : "#0f0e0d",
    textSec: dark ? "#9b9490" : "#5a5651",
    textMut: dark ? "#5a5651" : "#9b9490",
    accent: "#005e98",
    accentLight: dark ? "#3b9fd4" : "#005e98",
  };

  const statusDotColor = { ready: c.textMut, running: "#b45309", done: "#0a7c4e", error: "#b91c1c" };
  const modStatusColor = { running: "#b45309", done: "#0a7c4e", error: "#b91c1c" };

  return (
    <div style={{ fontFamily: "'IBM Plex Sans', sans-serif", background: c.bg, color: c.text, minHeight: "100vh", padding: "28px 20px", transition: "background 0.2s, color 0.2s" }}>
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=IBM+Plex+Sans:wght@400;500;600;700&family=IBM+Plex+Mono:wght@400;500&display=swap');
        * { box-sizing: border-box; }
        input, select { font-family: 'IBM Plex Sans', sans-serif; }
        textarea { font-family: 'IBM Plex Sans', sans-serif; }
        ::-webkit-scrollbar { width: 4px; } 
        ::-webkit-scrollbar-track { background: transparent; }
        ::-webkit-scrollbar-thumb { background: ${c.gutter}; border-radius: 2px; }
        @keyframes blink { 0%,100%{opacity:1}50%{opacity:0} }
        @keyframes fadeUp { from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:none} }
        @keyframes pulse { 0%,100%{opacity:1}50%{opacity:0.35} }
        .cursor { display:inline-block;width:2px;height:13px;background:${c.accentLight};margin-left:2px;animation:blink 0.8s step-end infinite;vertical-align:middle; }
        .result-block { animation: fadeUp 0.3s ease; }
        .module-chip:hover { opacity: 0.82; }
        .field-input:focus { background: ${c.gutter} !important; }
        .btn-primary:hover:not(:disabled) { opacity: 0.86; }
        .btn-primary:disabled { opacity: 0.38; cursor: not-allowed; }
        .btn-sec:hover { background: ${c.gutter} !important; }
        .pulse { animation: pulse 1.2s ease-in-out infinite; }
      `}</style>

      <div style={{ maxWidth: 1100, margin: "0 auto" }}>

        {/* Header */}
        <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", marginBottom: 36 }}>
          <div style={{ display: "flex", alignItems: "baseline", gap: 10 }}>
            <span style={{ fontFamily: "'IBM Plex Mono', monospace", fontSize: 10, letterSpacing: "0.2em", textTransform: "uppercase", color: c.textMut }}>FLIGHT</span>
            <span style={{ fontSize: 26, fontWeight: 700, letterSpacing: "-0.03em" }}>OPT<span style={{ color: c.accentLight }}>▸</span>MIZER</span>
          </div>
          <button onClick={() => setDark(!dark)} style={{ background: c.cardAlt, border: "none", borderRadius: 8, padding: "7px 10px", cursor: "pointer", fontSize: 16, color: c.textSec }}>
            {dark ? "☀️" : "🌙"}
          </button>
        </div>

        {/* Main grid */}
        <div style={{ display: "grid", gridTemplateColumns: "1fr 340px", gap: 16, alignItems: "start" }}>

          {/* LEFT */}
          <div>
            {/* Intake card */}
            <div style={{ background: c.card, borderRadius: 16, padding: 24, marginBottom: 16 }}>
              <div style={{ fontFamily: "'IBM Plex Mono', monospace", fontSize: 10, letterSpacing: "0.18em", textTransform: "uppercase", color: c.textMut, marginBottom: 4 }}>Research Parameters</div>
              <div style={{ fontSize: 19, fontWeight: 700, letterSpacing: "-0.02em", marginBottom: 18 }}>Where are you going?</div>

              {/* Row 1 */}
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, marginBottom: 10 }}>
                {[["Origin", origin, setOrigin, "PDX, LAX, JFK…"],["Destination", destination, setDestination, "LHR, NRT, CDG…"]].map(([label, val, setter, ph]) => (
                  <div key={label}>
                    <div style={{ fontFamily: "'IBM Plex Mono', monospace", fontSize: 9, letterSpacing: "0.14em", textTransform: "uppercase", color: c.textMut, marginBottom: 4 }}>{label}</div>
                    <input className="field-input" value={val} onChange={e => setter(e.target.value)} placeholder={ph}
                      style={{ background: c.cardAlt, border: "none", borderRadius: 8, padding: "9px 12px", fontSize: 14, color: c.text, width: "100%", outline: "none", transition: "background 0.15s" }} />
                  </div>
                ))}
              </div>

              {/* Row 2 */}
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, marginBottom: 10 }}>
                <div>
                  <div style={{ fontFamily: "'IBM Plex Mono', monospace", fontSize: 9, letterSpacing: "0.14em", textTransform: "uppercase", color: c.textMut, marginBottom: 4 }}>Target Date</div>
                  <input type="date" value={targetDate} onChange={e => setTargetDate(e.target.value)}
                    style={{ background: c.cardAlt, border: "none", borderRadius: 8, padding: "9px 12px", fontSize: 14, color: c.text, width: "100%", outline: "none" }} />
                </div>
                <div>
                  <div style={{ fontFamily: "'IBM Plex Mono', monospace", fontSize: 9, letterSpacing: "0.14em", textTransform: "uppercase", color: c.textMut, marginBottom: 4 }}>Flexibility (days ±)</div>
                  <input type="number" value={flexibility} onChange={e => setFlexibility(e.target.value)} min="0" max="14"
                    style={{ background: c.cardAlt, border: "none", borderRadius: 8, padding: "9px 12px", fontSize: 14, color: c.text, width: "100%", outline: "none" }} />
                </div>
              </div>

              {/* Row 3 */}
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, marginBottom: 10 }}>
                <div>
                  <div style={{ fontFamily: "'IBM Plex Mono', monospace", fontSize: 9, letterSpacing: "0.14em", textTransform: "uppercase", color: c.textMut, marginBottom: 4 }}>Max Budget (USD)</div>
                  <input type="number" value={budget} onChange={e => setBudget(e.target.value)} placeholder="800"
                    style={{ background: c.cardAlt, border: "none", borderRadius: 8, padding: "9px 12px", fontSize: 14, color: c.text, width: "100%", outline: "none" }} />
                </div>
                <div>
                  <div style={{ fontFamily: "'IBM Plex Mono', monospace", fontSize: 9, letterSpacing: "0.14em", textTransform: "uppercase", color: c.textMut, marginBottom: 4 }}>Max Layover (hours)</div>
                  <input type="number" value={maxLayover} onChange={e => setMaxLayover(e.target.value)} min="1" max="24"
                    style={{ background: c.cardAlt, border: "none", borderRadius: 8, padding: "9px 12px", fontSize: 14, color: c.text, width: "100%", outline: "none" }} />
                </div>
              </div>

              {/* Row 4 */}
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, marginBottom: 20 }}>
                <div>
                  <div style={{ fontFamily: "'IBM Plex Mono', monospace", fontSize: 9, letterSpacing: "0.14em", textTransform: "uppercase", color: c.textMut, marginBottom: 4 }}>Airlines (optional)</div>
                  <input value={airlines} onChange={e => setAirlines(e.target.value)} placeholder="Delta, United, Southwest…"
                    style={{ background: c.cardAlt, border: "none", borderRadius: 8, padding: "9px 12px", fontSize: 14, color: c.text, width: "100%", outline: "none" }} />
                </div>
                <div>
                  <div style={{ fontFamily: "'IBM Plex Mono', monospace", fontSize: 9, letterSpacing: "0.14em", textTransform: "uppercase", color: c.textMut, marginBottom: 4 }}>Trip Type</div>
                  <select value={tripType} onChange={e => setTripType(e.target.value)}
                    style={{ background: c.cardAlt, border: "none", borderRadius: 8, padding: "9px 12px", fontSize: 14, color: c.text, width: "100%", outline: "none", cursor: "pointer" }}>
                    <option value="roundtrip">Round Trip</option>
                    <option value="oneway">One Way</option>
                    <option value="openjaw">Open Jaw</option>
                  </select>
                </div>
              </div>

              {/* Module picker */}
              <div style={{ fontFamily: "'IBM Plex Mono', monospace", fontSize: 10, letterSpacing: "0.18em", textTransform: "uppercase", color: c.textMut, marginBottom: 4 }}>Analysis Modules</div>
              <div style={{ fontSize: 12, color: c.textMut, marginBottom: 12 }}>Select one or more — each runs a targeted research pass</div>

              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, marginBottom: 18 }}>
                {MODULES_ORDER.map(key => {
                  const mod = MODULE_DEFS[key];
                  const on = activeModules.has(key);
                  return (
                    <div key={key} className="module-chip" onClick={() => toggleModule(key)}
                      style={{ display: "flex", alignItems: "center", gap: 8, padding: "10px 12px", borderRadius: 10, background: on ? (dark ? "rgba(59,159,212,0.12)" : "rgba(0,94,152,0.08)") : c.cardAlt, cursor: "pointer", transition: "background 0.15s, opacity 0.15s", userSelect: "none" }}>
                      <div style={{ width: 7, height: 7, borderRadius: "50%", background: on ? c.accentLight : c.textMut, flexShrink: 0, transition: "background 0.15s" }} />
                      <span style={{ fontSize: 12, fontWeight: 500, color: on ? c.text : c.textSec, lineHeight: 1.3 }}>{mod.emoji} {mod.label}</span>
                    </div>
                  );
                })}
              </div>

              <button className="btn-primary" onClick={runAnalysis} disabled={isRunning || activeModules.size === 0}
                style={{ background: "linear-gradient(135deg, #005e98, #0577be)", border: "none", borderRadius: 10, padding: "12px 24px", color: "#fff", fontFamily: "'IBM Plex Sans', sans-serif", fontSize: 14, fontWeight: 600, cursor: "pointer", width: "100%", letterSpacing: "0.01em", transition: "opacity 0.15s" }}>
                {isRunning ? `Running ${MODULES_ORDER.filter(k => activeModules.has(k)).length} module${activeModules.size > 1 ? "s" : ""}…` : "Run Analysis"}
              </button>
            </div>

            {/* Results */}
            {MODULES_ORDER.filter(k => activeModules.has(k) && results[k] !== undefined).map(modKey => (
              <div key={modKey} className="result-block" style={{ background: c.card, borderRadius: 14, padding: 20, marginBottom: 12 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 10 }}>
                  <div style={{ width: 5, height: 5, borderRadius: "50%", background: modStatusColor[statuses[modKey]] || c.textMut, ...(statuses[modKey] === "running" ? { animation: "pulse 1.2s ease-in-out infinite" } : {}) }} />
                  <span style={{ fontFamily: "'IBM Plex Mono', monospace", fontSize: 9, letterSpacing: "0.16em", textTransform: "uppercase", color: modStatusColor[statuses[modKey]] || c.textMut }}>{MODULE_DEFS[modKey].label}</span>
                </div>
                <div style={{ fontSize: 13, lineHeight: 1.75, color: c.text, whiteSpace: "pre-wrap", wordBreak: "break-word" }}>
                  {results[modKey]}
                  {statuses[modKey] === "running" && <span className="cursor" />}
                </div>
              </div>
            ))}

            {/* Empty state */}
            {Object.keys(results).length === 0 && (
              <div style={{ background: c.card, borderRadius: 16, padding: 40, textAlign: "center" }}>
                <div style={{ fontSize: 32, marginBottom: 10 }}>✈️</div>
                <div style={{ fontSize: 13, color: c.textMut, lineHeight: 1.6 }}>Configure your search and hit Run Analysis.<br />Results stream here as each module completes.</div>
              </div>
            )}
          </div>

          {/* RIGHT sidebar */}
          <div>
            {/* Status */}
            <div style={{ background: c.card, borderRadius: 16, padding: 20, marginBottom: 14 }}>
              <div style={{ fontFamily: "'IBM Plex Mono', monospace", fontSize: 10, letterSpacing: "0.18em", textTransform: "uppercase", color: c.textMut, marginBottom: 10 }}>Status</div>
              <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "10px 12px", background: c.cardAlt, borderRadius: 10, marginBottom: 8 }}>
                <div style={{ width: 7, height: 7, borderRadius: "50%", background: statusDotColor[globalStatus] || c.textMut, ...(globalStatus === "running" ? { animation: "pulse 1.2s ease-in-out infinite" } : {}) }} />
                <span style={{ fontSize: 13, color: c.textSec }}>
                  {globalStatus === "ready" && "Ready to run"}
                  {globalStatus === "running" && "Analyzing…"}
                  {globalStatus === "done" && "Analysis complete"}
                </span>
              </div>
              {MODULES_ORDER.filter(k => activeModules.has(k) && statuses[k]).map(k => (
                <div key={k} style={{ display: "flex", alignItems: "center", gap: 7, padding: "6px 0" }}>
                  <div style={{ width: 5, height: 5, borderRadius: "50%", background: modStatusColor[statuses[k]] || c.textMut, ...(statuses[k] === "running" ? { animation: "pulse 1s ease-in-out infinite" } : {}), flexShrink: 0 }} />
                  <span style={{ fontSize: 11, color: c.textSec }}>{MODULE_DEFS[k].label}</span>
                </div>
              ))}
            </div>

            {/* Active count */}
            <div style={{ background: c.cardAlt, borderRadius: 14, padding: "16px 18px", marginBottom: 14 }}>
              <div style={{ fontFamily: "'IBM Plex Mono', monospace", fontSize: 24, fontWeight: 500, letterSpacing: "-0.02em", color: c.text }}>{activeModules.size}</div>
              <div style={{ fontSize: 11, color: c.textMut, marginTop: 2 }}>modules selected</div>
            </div>

            {/* Tips */}
            <div style={{ background: c.card, borderRadius: 16, padding: 20, marginBottom: 14 }}>
              <div style={{ fontFamily: "'IBM Plex Mono', monospace", fontSize: 10, letterSpacing: "0.18em", textTransform: "uppercase", color: c.textMut, marginBottom: 10 }}>Research Tips</div>
              {[
                ["01","Tue/Wed departures typically run 10–20% cheaper on domestic routes."],
                ["02","Book international 3–6 months out. Domestic sweet spot: 1–3 months."],
                ["03","Hidden city tickets void checked bags — carry-on only."],
                ["04","Pair Google Flights + Kayak alerts simultaneously for best coverage."],
                ["05","Clear cookies or go incognito before buying — dynamic pricing is real."],
              ].map(([n, tip]) => (
                <div key={n} style={{ display: "flex", gap: 9, padding: "8px 0", fontSize: 11.5, color: c.textSec, lineHeight: 1.5, borderTop: n !== "01" ? `1px solid ${c.gutter}` : "none" }}>
                  <span style={{ fontFamily: "'IBM Plex Mono', monospace", fontSize: 10, color: c.textMut, minWidth: 16, marginTop: 1 }}>{n}</span>
                  <span>{tip}</span>
                </div>
              ))}
            </div>

            {/* Actions */}
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              <button className="btn-sec" onClick={() => { setResults({}); setStatuses({}); setGlobalStatus("ready"); allResultsRef.current = {}; }}
                style={{ background: c.cardAlt, border: "none", borderRadius: 10, padding: "10px 16px", color: c.textSec, fontFamily: "'IBM Plex Sans',sans-serif", fontSize: 13, fontWeight: 500, cursor: "pointer", transition: "background 0.15s" }}>
                Clear Results
              </button>
              <button className="btn-sec" onClick={copyAll}
                style={{ background: c.cardAlt, border: "none", borderRadius: 10, padding: "10px 16px", color: c.textSec, fontFamily: "'IBM Plex Sans',sans-serif", fontSize: 13, fontWeight: 500, cursor: "pointer", transition: "background 0.15s" }}>
                Copy All to Clipboard
              </button>
            </div>
          </div>

        </div>
      </div>
    </div>
  );
}
