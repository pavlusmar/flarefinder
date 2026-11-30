import {commercialFacts, themeKey, verifiedPostingDate} from "./commercial-facts.js";

const $ = id => document.getElementById(id);

let companies = [];
let territory = new Map();
let token = sessionStorage.getItem("flarefinder-admin") || "";
let currentCompanyId = null;
let detailRequestId = 0;
let refreshBusy = false;
const activeResearchRequests = new Set();
const selectedCompanies = new Set();

const esc = s =>
  String(s ?? "").replace(/[&<>"']/g, c => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  }[c]));

const validLink = s => {
  try {
    const u = new URL(s);
    return ["https:", "http:"].includes(u.protocol)
      ? u.href
      : null;
  } catch {
    return null;
  }
};

const money = n =>
  n == null ? "—" :
  n >= 1e9 ? "$" + (n / 1e9).toFixed(1) + "B" :
  n >= 1e6 ? "$" + (n / 1e6).toFixed(1) + "M" :
  "$" + Math.round(n).toLocaleString();

const aiSignal = value => {
  const signals = list(value);
  if (!signals.length) return "unresearched";
  if (signals.some(s => s.signal === "strong")) return "strong";
  if (signals.some(s => s.signal === "possible")) return "possible";
  return "insufficient";
};

const pill = s =>
  `<span class="pill ${esc(s || "pending")}">${esc(s || "pending")}</span>`;

const notice = s => {
  $("notice").textContent = s;
};

async function api(path, opts = {}) {
  const headers = {
    "content-type": "application/json",
    ...(token ? { authorization: "Bearer " + token } : {}),
    ...opts.headers
  };

  const response = await fetch(path, {
    ...opts,
    headers,
    cache: "no-store"
  });

  const data = await response.json();

  if (!response.ok) {
    throw Error(data.error || "Request failed");
  }

  return data;
}

// --------------------------------------------------
// COMPANY LIST
// --------------------------------------------------

async function load() {
  try {
    const [stored, cohorts] = await Promise.all([api("/api/companies"), api("/api/territory")]);
    companies = stored;
    territory = new Map(cohorts.accounts.map(c => [c.id,c]));
    render();
  } catch (e) {
    notice(e.message);
  }
}

function pursuitFor(c) {
  try {
    const raw = c.pursuit_score ?? list(c.sources)[0]?.pursuit_score;
    return typeof raw === "string" ? JSON.parse(raw) : raw;
  }
  catch { return null; }
}
function engagementFor(c) {
  return pursuitFor(c)?.readiness || {total:null,dimensions:[]};
}
function attractivenessFor(c) {
  return pursuitFor(c)?.account;
}
function igniteQuadrant(potential,readiness) {
  if (potential == null || readiness == null) return "Unassessed";
  return potential>=70 ? (readiness>=70?"Pursue":"Develop") : (readiness>=70?"Activate":"Nurture");
}
function priorityFor(c) {
  const p = pursuitFor(c);
  const baseScore = c.summary && p?.status === "scored" ? (attractivenessFor(c)?.total ?? p.total) : null;
  const tas = tasTableValue(c);
  // Illustrative planning bands, not official Cloudflare thresholds.
  const tasScore = tas == null ? null : tas < 10000 ? 20 : tas < 25000 ? 40 : tas < 50000 ? 60 : tas < 100000 ? 80 : 100;
  const tasWeight = 0; // Unvalidated budget scenarios must not change account priority.
  const score = baseScore == null ? null : tasScore == null ? baseScore : Math.round(baseScore * (1-tasWeight) + tasScore * tasWeight);
  const opportunities = list(c.cloudflare_opportunities);
  const ai = list(c.ai_signals);
  const strong = ai.filter(x => x.signal === "strong" && /\[S\d+\]/.test(x.evidence || "") && !["AI Cost & Inference Economics", "Multi-Model Operations"].includes(x.theme));
  const sourced = opportunities.filter(x => /\[S\d+\]/.test(x.evidence || ""));
  const qualified = c.digital_native === "yes";
  const quality = c.confidence === "low" ? "Low confidence" : c.confidence === "high" ? "High confidence" : "Medium confidence";
  let tier = "Unassessed";
  if (score !== null) {
    tier = !qualified ? "T4 · Validate fit" : score >= 75 && c.confidence !== "low" && (sourced.length || strong.length) ? "T1 · Prioritize" : score >= 55 ? "T2 · Qualify" : "T3 · Investigate";
  }
  const potentialTier = tier;
  const engagement = engagementFor(c);
  tier = qualified ? igniteQuadrant(score, engagement.total) : "Unassessed";
  const datedFunding = c.last_funding_date && /^20\d\d/.test(c.last_funding_date) ? "Funding " + c.last_funding_date : "";
  const leading = sourced.sort((a,b) => ({high:3,medium:2,low:1}[b.confidence]||0)-({high:3,medium:2,low:1}[a.confidence]||0))[0];
  const signal = strong[0];
  const reason = score === null ? "Research required before prioritization" :
    [datedFunding, leading ? leading.pillar + ": " + leading.hypothesis : "", signal ? signal.theme + ": " + signal.hypothesis : ""].filter(Boolean).join(" · ").slice(0, 190) ||
    "No sufficiently sourced workload trigger; validate fit";
  return {score,baseScore,tas,tasScore,tasWeight,tier,potentialTier,engagement,reason,quality,pillar:leading?.pillar || "Unverified",ai:signal?.theme || "Not established"};
}
function inTerritory(c) {
  const choice = $("cohortFilter")?.value || "active";
  const label = territory.get(c.id);
  if (choice === "all") return true;
  if (choice === "legacy") return !label?.active;
  if (choice === "active") return !!label?.active;
  return !!label?.active && label.account_segment === choice;
}
function rankedTerritory() {
  const result = companies.filter(inTerritory).map(c => ({...c, priority:priorityFor(c)}));
  result.sort((a,b) => (b.priority.score ?? -1)-(a.priority.score ?? -1) || a.name.localeCompare(b.name));
  let rank=0;
  for (const c of result) if(c.priority.score !== null) c.rank=++rank;
  return result;
}

function updateSelectionLabel() {
  $("batchBtn").textContent = "▶ Research selected (" + selectedCompanies.size + ")";
}
function visibleResearchCandidates() {
  const q = $("search").value.toLowerCase();
  const native = $("nativeFilter").value;
  const status = $("statusFilter").value;
  const tier = $("tierFilter")?.value || "";
  return rankedTerritory().filter(c =>
    (c.name + " " + (c.sector || "") + " " + (c.description || "")).toLowerCase().includes(q) &&
    (!native || c.digital_native === native) &&
    (!status || (c.status || "pending") === status) &&
    (!tier || c.priority.tier.startsWith(tier)) &&
    !["running","pending","complete"].includes(c.status)
  );
}
function render() {
  const q = $("search").value.toLowerCase();
  const native = $("nativeFilter").value;
  const status = $("statusFilter").value;
  const tier = $("tierFilter")?.value || "";
  const ranked = rankedTerritory();
  const items = ranked.filter(c =>
    (c.name + " " + (c.sector || "") + " " + (c.description || "")).toLowerCase().includes(q) &&
    (!native || c.digital_native === native) &&
    (!status || (c.status || "pending") === status) &&
    (!tier || c.priority.tier.startsWith(tier))
  );
  $("total").textContent = ranked.length;
  $("done").textContent = ranked.filter(c => c.status === "complete").length;
  $("native").textContent = ranked.filter(c => c.digital_native === "yes").length;
  $("pending").textContent = ranked.filter(c => c.status !== "complete").length;
  $("rows").innerHTML = items.length ? items.map(c => `
    <tr>
      <td><input type="checkbox" class="select-company" data-select-id="${esc(c.id)}" ${selectedCompanies.has(c.id) ? "checked" : ""} ${c.status === "running" ? "disabled" : ""} aria-label="Select ${esc(c.name)}"></td>
      <td class="score">${c.rank ?? "—"}</td>
      <td><div class="company-name">${esc(c.name)}</div><div class="meta">${esc(territory.get(c.id)?.account_segment || "Outside selected cohort")} · ${esc(territory.get(c.id)?.source || "Imported account")}</div><div class="description">${esc(c.sector || c.description || "No description")}</div></td>
      <td><strong>${esc(c.priority.tier)}</strong><div class="description" title="${esc(c.priority.reason)}">${esc(c.priority.reason)}</div><div class="meta">${esc(c.priority.quality)}</div></td>
      <td class="score" title="${esc(c.priority.baseScore == null ? "Unassessed" : "Base attractiveness: "+c.priority.baseScore+"; "+(c.priority.tasScore == null ? "TAS unknown, no adjustment" : Math.round((1-c.priority.tasWeight)*100)+"% base + "+Math.round(c.priority.tasWeight*100)+"% illustrative TAS band: "+c.priority.tasScore))}">${c.priority.score ?? "—"}</td>\n      <td class="score" title="Illustrative annual overall TAS, not verified spend">${formatTas(tasTableValue(c))}</td>
      <td>${esc(c.priority.pillar)}</td>
      <td>${esc(c.priority.ai)}</td>
      <td>${pill(c.status || "pending")}</td>
      <td><button class="link-btn" data-id="${esc(c.id)}">View signals →</button></td>
    </tr>`).join("") : '<tr><td class="empty" colspan="10">No matching companies.</td></tr>';
  document.querySelectorAll("[data-id]").forEach(b => b.onclick = () => detail(b.dataset.id));
  document.querySelectorAll("[data-select-id]").forEach(b => b.onchange = () => { if (b.checked) selectedCompanies.add(b.dataset.selectId); else selectedCompanies.delete(b.dataset.selectId); updateSelectionLabel(); });
}

// Curated, verified Cloudflare customer stories. These are peer proof points,
// never evidence that the prospect has the same needs.
const CASE_STUDIES = [
  { name: "Tightknit", url: "https://www.cloudflare.com/case-studies/tightknit/", pillar: "Build", themes: ["Build & Scale AI Applications"], products: "Workers, KV, Queues, Workflows", outcome: "Built and scaled its application with Cloudflare's developer platform." },
  { name: "TrueLayer", url: "https://www.cloudflare.com/case-studies/truelayer/", pillar: "Protect", themes: ["Secure AI Applications & Agents"], products: "DNS, Access, Zero Trust", outcome: "Secured access to internal applications and simplified infrastructure management." },
  { name: "Applied Systems", url: "https://www.cloudflare.com/en-gb/case-studies/applied-systems/", pillar: "Protect", themes: ["Secure AI Applications & Agents"], products: "Zero Trust, WAF", outcome: "Unified security controls and improved granular access to internal applications." }
];

function accountPriority(company, opportunities, signals, hiring = []) {
  if (!company.summary && company.status !== "complete") return { tier: "Not assessed", reason: "Research pending or unavailable" };
  const digital = company.digital_native === "yes";
  const high = opportunities.filter(o => o.confidence === "high").length;
  const medium = opportunities.filter(o => o.confidence === "medium").length;
  const strongAi = signals.some(s => s.signal === "strong");
  // Hiring is a modest prioritization boost, never proof of an active buying cycle.
  const hiringBoost = hiring.some(h => h.confidence === 'high' || h.confidence === 'medium') ? 1 : 0;
  const evidence = high * 3 + medium * 2 + (strongAi ? 2 : 0) + hiringBoost;
  if (digital && evidence >= 5) return { tier: "T1 · Prioritize", reason: "Digital-native fit and multiple evidence-backed product opportunities" };
  if (digital && evidence >= 2) return { tier: "T2 · Qualify", reason: "Digital-native fit with at least one plausible evidence-backed opportunity" };
  if (digital) return { tier: "T3 · Investigate", reason: "Digital-native fit, but limited validated technical opportunity evidence" };
  return { tier: "T4 · Validate fit", reason: "Digital-native qualification is negative or uncertain" };
}

function relevantCaseStudies(opportunities, signals) {
  const pillars = new Set(opportunities.filter(o => o.hypothesis && o.evidence && o.evidence !== "No specific evidence identified.").map(o => o.pillar));
  const themes = new Set(signals.filter(s => ["strong", "possible"].includes(s.signal)).map(s => s.theme));
  return CASE_STUDIES.map(story => {
    const reasons = [];
    if (pillars.has(story.pillar)) reasons.push(story.pillar + " opportunity");
    if (story.themes.some(t => themes.has(t))) reasons.push("related AI commercial theme");
    return { ...story, reasons };
  }).filter(story => story.reasons.length).slice(0, 3);
}


function tasIndustryBaseline(sector) {
  const s = String(sector || "").toLowerCase();
  if (/bank|financ|fintech|insur/.test(s)) return {pct:5.5, label:"Financial services"};
  if (/retail|commerce|marketplace/.test(s)) return {pct:5, label:"Retail / commerce"};
  if (/manufactur|industrial/.test(s)) return {pct:2, label:"Manufacturing"};
  if (/health|medical/.test(s)) return {pct:4.1, label:"Healthcare"};
  if (/consult|it service/.test(s)) return {pct:10.5, label:"IT services"};
  return {pct:8.6, label:"Software / technology proxy"};
}
function tasRevenueScenario(c) {
  // Prefer an explicitly labelled, company-specific annual revenue figure in
  // retrieved sources. Never mistake funding, valuation or transaction volume for revenue.
  const observations = commercialFacts(c,list(c.sources)).revenue;
  if (observations.length) return {millions:null, kind:"Revenue observations",note:"Select a reporting period and currency before entering a USD scenario. Source excerpts below preserve estimates, historical revenue and ARR separately."};
  // Explicit low-confidence planning proxy, not reported revenue or actual IT spend.
  const raw = String(c.employees || "").replace(/,/g,"").trim();
  const match = raw.match(/^(\d+)(?:\s*[-–—]\s*(\d+))?\s*\+?$/);
  if (match) {
    const lo = Number(match[1]), hi = match[2] ? Number(match[2]) : lo;
    if (lo > 0 && hi >= lo && hi <= 1000000) {
      const headcount = (lo + hi) / 2;
      return {millions:headcount * 10000 / 1e6, budgetProxy:true, kind:"Headcount-based technology budget scenario (low confidence)",note:"No sourced USD annual revenue. Uses employee count "+raw+" and an illustrative $10,000 annual technology budget per employee. Not reported revenue, actual spend or a Cloudflare benchmark. This is a broad company-size proxy, not engineering headcount or production usage. Replace with a validated workload estimate when available."};
    }
  }
  return {millions:null,note:"No sufficiently explicit USD annual revenue or usable employee count. Enter a sourced revenue figure manually.",kind:"Revenue not verified"};
}
function tasTableValue(c) {
  const scenario = tasRevenueScenario(c);
  if (scenario.millions == null || !Number.isFinite(scenario.millions) || scenario.millions <= 0) return null;
  const baseline = tasIndustryBaseline(c.sector);
  return scenario.millions * 1e6 * (scenario.budgetProxy ? 1 : baseline.pct / 100) * 0.03;
}
function formatTas(value) {
  return value == null ? "—" : value >= 1e6 ? "$" + (value / 1e6).toFixed(2) + "m" : "$" + Math.round(value / 1000).toLocaleString() + "k";
}
function tasSection(c) {
  const baseline = tasIndustryBaseline(c.sector);
  const scenario = tasRevenueScenario(c);
  return `<section class="brief-tas"><h3>Commercial potential · Annual TAS — ${formatTas(tasTableValue(c))} (scenario)</h3>
    <p class="meta">Calculated scenarios, not verified Cloudflare spend or sales forecasts. AI TAS is a subset of overall TAS; do not add the two.</p>
    <div class="brief-signal">
      <div id="tasResult" class="info">Calculating overall and AI TAS…</div>
      <p class="meta"><strong>${esc(scenario.kind)}</strong> · ${esc(scenario.note)}</p>
      <label>${scenario.budgetProxy ? "Estimated technology budget (USD millions)" : "Annual revenue (USD millions)"}
        <input id="tasRevenue" type="number" min="0" step="0.01" placeholder="Unknown — enter sourced revenue" style="width:100%;margin-top:5px" ${scenario.millions != null ? 'value="'+scenario.millions.toFixed(2)+'"' : ''}>
      </label>
      <label>Technology spend % <input id="tasIT" type="number" min="0" max="100" step="0.1" value="${scenario.budgetProxy ? 100 : baseline.pct}" ${scenario.budgetProxy ? "disabled" : ""} style="width:85px"></label>
      <label>Overall Cloudflare-addressable low % <input id="tasLow" type="number" min="0" max="100" step="0.1" value="1" style="width:75px"></label>
      <label>Overall Cloudflare-addressable high % <input id="tasHigh" type="number" min="0" max="100" step="0.1" value="5" style="width:75px"></label>
      <label>AI share of technology spend % <input id="tasAIShare" type="number" min="0" max="100" step="0.1" value="15" style="width:75px"></label>
      <label>AI Cloudflare-addressable low % <input id="tasAILow" type="number" min="0" max="100" step="0.1" value="2" style="width:75px"></label>
      <label>AI Cloudflare-addressable high % <input id="tasAIHigh" type="number" min="0" max="100" step="0.1" value="10" style="width:75px"></label>
      <details><summary class="meta">Method, assumptions and limitations</summary>
        <p class="meta">Technology budget = annual revenue × technology spend %. Overall TAS = technology budget × 1–5% addressable share. AI budget = technology budget × 15% AI allocation. AI TAS = AI budget × 2–10% addressable share. Displayed central estimates are arithmetic midpoints of each range, not forecasts. AI TAS is already part of overall TAS and must not be added to it. All percentages are editable, illustrative planning assumptions; no validated AI budget, pricing, spend or official Cloudflare sizing methodology is implied. Funding is never treated as revenue. Revenue is only prefilled from source-reported USD revenue. If unavailable, a clearly labelled headcount-based technology budget scenario is used where possible; in that mode the budget is entered directly and the technology percentage is fixed at 100%. Neither proxy affects IGNITE ranking. Revenue and headcount are scale indicators, not consumption forecasts. Manual edits are local calculator scenarios. Validate production request volume, compute, storage, security requirements and paid product pricing before sizing an opportunity.</p>
      </details>
    </div>
  </section>`;
}
function wireTas() {
  const ids = ["tasRevenue","tasIT","tasLow","tasHigh","tasAIShare","tasAILow","tasAIHigh"];
  const inputs = ids.map(id => $(id));
  if (inputs.some(x => !x)) return;
  const update = () => {
    const vals = inputs.map(x => x.value.trim() === "" ? NaN : Number(x.value));
    const [revenue,it,low,high,aiShare,aiLow,aiHigh] = vals;
    const out = $("tasResult");
    if (!vals.every(Number.isFinite) || revenue <= 0 ||
        [it,low,high,aiShare,aiLow,aiHigh].some(x => x < 0 || x > 100) ||
        high < low || aiHigh < aiLow) {
      out.textContent = !Number.isFinite(revenue) || revenue <= 0 ? "TAS unavailable: enter a positive revenue or technology budget estimate above." : "Check percentage assumptions (0–100%; high must be ≥ low).";
      return;
    }
    const tech = revenue * 1e6 * it / 100;
    const overallMin = tech * low / 100;
    const overallMax = tech * high / 100;
    const aiBudget = tech * aiShare / 100;
    const aiMin = Math.min(overallMin, aiBudget * aiLow / 100);
    const aiMax = Math.min(overallMax, aiBudget * aiHigh / 100);
    const fmt = n => "$" + Math.round(n).toLocaleString("en-US");
    const midpoint = (a,b) => fmt((a+b)/2);
    out.innerHTML =
      '<strong>Overall Cloudflare TAS: ' + midpoint(overallMin,overallMax) + '/yr</strong>' +
      '<div class="meta">Range: ' + fmt(overallMin) + '–' + fmt(overallMax) + '/yr</div>' +
      '<strong>AI TAS (subset): ' + midpoint(aiMin,aiMax) + '/yr</strong>' +
      '<div class="meta">Range: ' + fmt(aiMin) + '–' + fmt(aiMax) + '/yr</div>' +
      '<div class="meta">Assumed technology spend: ' + fmt(tech) + '/yr · AI budget: ' + fmt(aiBudget) + '/yr</div>' +
      (aiBudget * aiHigh / 100 > overallMax || aiBudget * aiLow / 100 > overallMin ? '<div class="meta">AI scenario capped at corresponding overall bounds; review addressable-share assumptions.</div>' : '');
  };
  inputs.forEach(x => x.addEventListener("input", update));
  update();
}

// --------------------------------------------------
// RESEARCH DISPLAY
// --------------------------------------------------

function list(value) {
  let items = [];

  try {
    items = typeof value === "string"
      ? JSON.parse(value)
      : value || [];
  } catch {
    items = [];
  }

  return Array.isArray(items) ? items : [];
}

function listHtml(value) {
  const items = list(value);

  return items.length
    ? "<ul>" +
      items.map(x => `<li>${esc(x)}</li>`).join("") +
      "</ul>"
    : "<p>No verified evidence found.</p>";
}

function renderResearchQuality(company) {
  const q = company.quality;
  const stage = company.stage ? '<p class="meta" id="processingStage">Processing stage · ' + esc(company.stage.replace(/_/g, " ")) + '</p>' : "";
  if (!q) return stage + '<p class="meta">Research quality · No published review recorded</p>';
  const dimensions = Object.entries(q.dimensions || {}).map(([key,value]) =>
    '<li>' + esc(key.replace(/_/g, " ")) + ' · ' + esc(typeof value === "object" ? value?.score : value) + '</li>').join("");
  return stage + `<details class="brief-details" ${q.status === "passed" ? "" : "open"}><summary>Research quality · ${esc(q.score ?? "Unscored")} · ${esc(q.status)}</summary>
    <p>Initial score ${esc(q.initial_score ?? "—")} · Selected score ${esc(q.score ?? "—")} · ${esc(q.revision_count ?? 0)} revisions</p>
    <p class="meta">Evidence collected ${esc(company.researched_at || "Unknown")} · Analyzed ${esc(company.analyzed_at || "Unknown")}</p>
    <p class="meta">Analyst ${esc(q.analyst_model)} · Evaluator ${esc(q.evaluator_model)}</p>
    <ul>${dimensions}</ul>
    ${(q.warnings || []).map(w => '<p>' + esc(w) + '</p>').join("")}
    <p>Reference cases · ${(q.references || []).map(r => esc(typeof r === "string" ? r : r.name)).join(", ") || "None"}</p>
    </details>`;
}

function researchButtonText(status) {
  switch (status) {
    case "complete":
      return "↻ Refresh research";
    case "running":
      return "⏳ Research running";
    case "pending":
      return "▶ Prioritize research";
    case "failed":
      return "↻ Retry research";
    default:
      return "▶ Research company";
  }
}

async function detail(id, silent = false) {
  const requestId = ++detailRequestId;

  try {
    const c = await api(
      "/api/companies/" + encodeURIComponent(id)
    );

    if (requestId !== detailRequestId) return;

    currentCompanyId = id;
    $("detailName").textContent = c.name;
    $("overlay").classList.remove("hidden");

    const sources = list(c.sources);
    const perspective = sources[0]?.customer_perspective || {};
    const pursuit = pursuitFor(c);
    const priorities = Array.isArray(perspective.priorities) ? perspective.priorities : [];
    const opportunities = list(c.cloudflare_opportunities);
    const aiSignals = list(c.ai_signals).filter((s,i,all)=>all.findIndex(x=>themeKey(x.theme)===themeKey(s.theme))===i);
    const hiring = sources.flatMap(source => Array.isArray(source.hiring_signals) ? source.hiring_signals : [])
      .filter((h, i, all) => all.findIndex(x => x.role === h.role && x.evidence === h.evidence) === i);
    const priority = priorityFor(c);
    const pillars = [...new Set(["Connect", "Protect", "Build", ...opportunities.map(o => o.pillar)])];
    const standardThemes = ["Build & Scale AI Applications", "Secure AI Applications & Agents", "Optimise AI Inference & Delivery", "AI Cost & Inference Economics", "Multi-Model Operations"];
    const link = validLink(c.crunchbase_url);
    const cite = value => esc(value || "").replace(/\[S(\d+)\]/g, (match, n) =>
      Number(n) > 0 && Number(n) <= sources.length ? '<a class="citation" href="#source-' + n + '">' + match + '</a>' : match);
    const aiSourceExcerpt = evidence => {
      const ref = /\[S(\d+)\]/.exec(evidence || "");
      if (!ref) return "";
      const source = sources[Number(ref[1]) - 1];
      if (!source) return "";
      const raw = String(source.snippet || "").replace(/\s+/g, " ").trim();
      if (!raw) return "";
      // A short verbatim excerpt, not an AI-generated interpretation of the source.
      const sentence = raw.split(/(?<=[.!?])\s+/).find(x => x.length >= 35 && !/^\s*(?:#|\||\[)/.test(x)) || raw;
      return sentence.length > 210 ? sentence.slice(0, 207).trimEnd() + "…" : sentence;
    };
    const businessHighlights = priorities.filter(p => p.basis === "stated" && /\[S\d+\]/.test(p.evidence || "")).slice(0, 3);
    const mainOpportunity = opportunities.find(o => o.confidence !== "low" && /\[S\d+\]/.test(o.evidence || ""));
    const reason = ([businessHighlights[0]?.priority ? businessHighlights[0].priority + " " + businessHighlights[0].evidence : "", mainOpportunity?.signal || "", mainOpportunity?.pillar ? mainOpportunity.pillar + " discovery hypothesis — not a verified requirement" : ""].filter(Boolean).join(" · ") || priority.reason);
    const scoredAt = sources[0]?.scored_at || c.researched_at;
    const scoreCaveat = "Attractiveness and readiness use the published evidence scores. TAS is illustrative.";
    const relatedPriority = priorities.find(p => p.id && p.id === mainOpportunity?.priority_id);
    const commercialNarrative = mainOpportunity ? [
      {label:"Business priority", value:relatedPriority ? relatedPriority.priority + " — " + relatedPriority.why_it_matters + " " + relatedPriority.evidence : "Priority linkage requires verification"},
      {label:"Technical initiative", value:mainOpportunity.signal || mainOpportunity.evidence},
      {label:"Potential consequence", value:mainOpportunity.implication},
      {label:"Cloudflare hypothesis", value:mainOpportunity.hypothesis + " Potential fit: " + mainOpportunity.product_fit},
      {label:"What could rule it out", value:mainOpportunity.limitations},
      {label:"How to qualify", value:mainOpportunity.discovery_question}
    ] : [];

    // Keep imported Crunchbase fields unchanged. Display clearly labelled
    // sourced research facts when the import lacks headcount/funding.
    const facts = commercialFacts(c,sources);
    const observed = values => values.map(x=>esc(x.value)+" "+cite(x.ref)).join(" · ");
    const headcountDisplay = c.employees ? esc(c.employees) : observed(facts.headcount) || "Unknown";
    const fundingDisplay = c.funding_usd != null ? money(c.funding_usd) : observed(facts.funding) || "Unknown";
    const statusMessage =
      c.status === "running"
        ? "Research is running in the background."
        : c.status === "pending"
          ? "Research is queued. Scheduled processing runs every 5 minutes."
          : c.status === "failed"
            ? (c.error || "Latest run failed.") + (c.summary ? " Showing the previous publication." : " No report published.")
            : c.status === "complete"
              ? "Saved report available."
              : "Research has not yet been completed.";

    $("detailContent").innerHTML = `
      <div class="research-export-tools" style="display:flex;flex-wrap:wrap;gap:8px;margin-bottom:12px">
        <button type="button" class="primary" id="copyFullResearch">Copy readable research</button>
        <button type="button" id="downloadFullResearch">Export research (.txt)</button>
        <button type="button" id="expandResearch">Expand all</button>
        <button type="button" id="collapseResearch">Collapse all</button>
        <button type="button" id="reloadResearch">Reload saved report</button>
      </div>
      <p class="meta" id="exportFeedback" role="status" aria-live="polite">Report stays open while background status updates continue.</p>
      <div class="meta">
        ${esc(c.sector || "Unclassified")} ·
        ${headcountDisplay} employees ·
        ${fundingDisplay} funding ·
        Growth score ${c.growth_score ?? "—"} ·
        Prediction ${esc(c.growth_prediction || "—")} ·
        Last funding ${esc(c.last_funding_date || "—")}
      </div>

      <p>${esc(c.description || "")}</p>

      ${link ? `
        <p>
          <a href="${esc(link)}"
             target="_blank"
             rel="noopener noreferrer">
            Crunchbase profile ↗
          </a>
        </p>
      ` : ""}

      <div class="info">${esc(statusMessage)}</div>

      <button class="primary research-btn" id="researchOne"
        ${["running","queued"].includes(c.status)
          ? "disabled"
          : ""}>
        ${researchButtonText(c.status)}
      </button>
      ${sources.length ? `<details class="brief-details"><summary>Reanalyze saved evidence</summary>
        <p class="meta">Use the saved sources for another analysis and independent review. This makes model calls and uses zero search calls.</p>
        <label>Analyst model <select id="analysisModel"><option value="">Configured default</option></select></label>
        <label>Evidence snapshot <select id="analysisDossier"><option value="">Latest saved evidence</option></select></label>
        <button type="button" id="loadBenchmark">Load model choices and comparison history</button>
        <div id="benchmarkResults" class="meta" aria-live="polite"></div>
        <label><input type="checkbox" id="analysisReferences" checked> Use reference reports</label>
        <button type="button" id="reanalyze" ${["running","queued"].includes(c.status) ? "disabled" : ""}>Run analysis</button>
      </details>` : ""}
      <section class="brief-signal">
        <h3>Top 5 Buyer Signals · Manual qualification</h3>
        <p class="meta">Screen the latest saved evidence, including unpublished research. One focused model call, no new searches. These are candidate signals, not confirmed buying intent.</p>
        <button type="button" id="buyerSignals">Run buyer signals</button>
        <div id="buyerSignalsOutput" aria-live="polite"></div>
      </section>
      ${renderResearchQuality(c)}
      <button type="button" id="versionHistory">Compare saved versions and inspect unpublished candidates</button>
      <div id="versionOutput" aria-live="polite"></div>
            <p class="info" id="researchFeedback" role="status" aria-live="polite"></p>

      <div class="priority-summary brief-hero">
        <div class="priority-head"><strong>${esc(priority.tier)}</strong><strong>${esc(priority.score ?? "—")}/100</strong></div>
        <p><strong>Why this account:</strong> ${cite(reason)}</p>\n        <p class="meta">${esc(scoreCaveat)}</p>
        <p class="meta">Territory rank: ${rankedTerritory().find(x => x.id === c.id)?.rank ?? "Unranked"} · ${esc(priority.quality)} · Absolute score determines priority; rank compares researched accounts.</p>
      </div>
      <div class="brief-stats"><span>Research: <strong>${esc(c.confidence || "unknown")} confidence</strong></span><span>Readiness: <strong>${esc(priority.engagement.total ?? "—")}/100</strong></span></div>
      ${mainOpportunity ? '<section class="brief-signal"><h3>Strongest opportunity</h3><p>'+cite(mainOpportunity.hypothesis)+'</p><p>'+cite(mainOpportunity.evidence)+'</p><p><strong>What could rule it out</strong> '+cite(mainOpportunity.limitations)+'</p><p><strong>First conversation</strong> '+cite(list(c.questions)[0] || mainOpportunity.discovery_question)+'</p></section>' : '<p>No qualified opportunity identified.</p>'}
      <details><summary>Company priorities and other hypotheses</summary><section class="brief-priorities">
        <h3>Company priorities &amp; strategic direction</h3>
        <p class="meta">Company-stated priorities are distinguished from inferred ones. These are outside-in findings, not confirmed customer conversations.</p>
        ${perspective.mission ? '<p><strong>What they are working toward:</strong> ' + cite(perspective.mission) + '</p>' : ''}
        ${priorities.length ? priorities.map((p, i) => `
          <div class="brief-signal">
            <div class="signal-head"><strong>${i + 1}. ${esc(p.priority)}</strong><span class="mini-status">${esc(p.basis === "stated" ? "Company-stated" : "Inferred")}</span></div>
            ${p.initiative ? '<p><strong>Initiative:</strong> '+ cite(p.initiative) + '</p>' : ''}
            ${p.why_it_matters ? '<p>' + cite(p.why_it_matters) + '</p>' : ''}
            <div class="meta">Evidence: ${cite(p.evidence || "Not established")}</div>
          </div>`).join("") : '<p class="meta">No sufficiently evidenced strategic priorities identified yet.</p>'}
        ${perspective.business_tension ? '<p class="meta"><strong>Potential business tradeoff:</strong> ' + cite(perspective.business_tension) + '</p>' : ''}
      </section>
      <h3>Cloudflare opportunities</h3>
      <p class="meta">Outside-in hypotheses, not verified customer problems.</p>
      ${pillars.map(p => {
        const matches = opportunities.filter(o => o.pillar === p);
        return '<div class="brief-signal"><strong>' + esc(p || 'Unclassified') + '</strong>' +
          (matches.length ? matches.map(o =>
            '<p><strong>Research signal:</strong> ' + cite(o.signal || o.evidence) + '</p>' +
            '<p class="meta"><strong>Cloudflare fit:</strong> ' + esc(o.product_fit || "To qualify") + '</p>'
          ).join("") : '<p class="meta">No specific evidenced opportunity.</p>') + '</div>';
      }).join("")}
      <h3>AI opportunity signals</h3>
      <p class="meta">AI economics and multi-model signals are exploratory and not separately scored.</p>
      ${[...aiSignals,...standardThemes.filter(theme=>!aiSignals.some(s=>themeKey(s.theme)===themeKey(theme))).map(theme=>({theme,signal:"insufficient"}))].map(signal =>
        '<div class="brief-ai-row"><div class="signal-head"><strong>' + esc(signal.theme) + '</strong>' + pill(signal.signal) + '</div><p class="meta">' +
        cite(signal.hypothesis || aiSourceExcerpt(signal.evidence) || "Insufficient public evidence.") + ' ' + cite(signal.evidence) + '</p></div>'
      ).join("")}
      </details><h3>Recommended stakeholders</h3>
      ${(sources[0]?.recommended_stakeholders || []).map(h => '<div class="brief-signal"><strong>' + esc(h.name ? h.name + ' — ' + h.role : h.role + ' (name not verified)') + '</strong>' + (h.signals || []).map(signal => '<p>' + cite(signal) + '</p>').join('') + '</div>').join('') || '<p class="meta">No verified stakeholder recommendations saved. Refresh this account to discover relevant people and roles.</p>'}
      <details class="brief-details"><summary>Discovery questions</summary>
      ${listHtml(c.questions)}
      </details>
      <details class="brief-details"><summary>Supporting commercial reasoning</summary>
      ${commercialNarrative.map(step => '<div class="brief-signal"><strong>' + esc(step.label) + '</strong><p>' + cite(step.value) + '</p></div>').join("")}
      </details>
      <details class="brief-details"><summary>IGNITE scoring and saved assessment</summary>
      <h3>Account attractiveness · IGNITE · ${esc(pursuit?.model || "Unscored")}</h3>
      ${pursuit?.status === 'scored' && pursuit.account ? `
        <p><strong>${esc(pursuit.account.total)}/100 base · ${esc(priority.score)}/100 account potential</strong></p>
        <p class="meta">Is this company worth pursuing? Not a confirmed Cloudflare opportunity.</p>
        ${(attractivenessFor(c)?.dimensions || []).map(d => `
          <div class="opportunity"><strong>${esc(d.label)}: ${esc(Math.round(d.score / 4 * d.weight))}/${esc(d.weight)} points</strong>
          <div class="meta">Rubric: ${esc(d.score)}/4 · ${esc(d.reason || "Saved assessment")}</div></div>`).join('')}
        <h3>Engagement readiness · IGNITE</h3>
        <p><strong>${esc(priority.engagement.total ?? "—")}/100 · ${esc(priority.tier)}</strong></p>
        ${priority.engagement.dimensions.map(d=>`<p>${esc(d.label)}: ${Math.round(d.score*d.weight/4)}/${d.weight}</p>`).join("")}
        <p class="meta">70/100 threshold on both axes. Engagement readiness is not verified buying intent.</p>
        <h3>Saved readiness assessment</h3>
        <p><strong>${esc(pursuit.readiness?.total ?? '—')}/100 · ${esc(pursuit.readiness?.tier || 'Unknown')}</strong></p>
        <p class="meta">How much of the technical need, timing and access is actually evidenced?</p>
        ${(pursuit.readiness?.dimensions || []).map(d => `
          <div class="opportunity"><strong>${esc(d.label)}: ${esc(Math.round(d.score / 4 * d.weight))}/${esc(d.weight)} points</strong>
          <div class="meta">Saved rubric: ${esc(d.score)}/4</div></div>`).join('')}
        <p><strong>Suggested next action:</strong> ${esc(({Pursue:"Prioritize AE discovery; involve SE after qualification.",Develop:"Develop account and validate initiative timing.",Activate:"Qualify efficiently against commercial potential.",Nurture:"Monitor triggers."})[priority.tier] || "Research required")}</p>
        <p><strong>Best-supported pillar:</strong> ${esc(pursuit.primary_pillar || 'Not established')}</p>
        <p class="meta">${esc(pursuit.caveat || '')}</p>
      ` : pursuit?.status === 'scored' ? `
        <p><strong>Legacy pursuit score: ${esc(pursuit.total)}/100 · ${esc(pursuit.tier)}</strong></p>
        <p class="meta">Refresh research to generate separate attractiveness and readiness scores.</p>
      ` : `
        <p><strong>Not evaluated</strong></p>
        <p class="meta">${esc(pursuit?.caveat || 'Refresh research to evaluate.')}</p>
      `}
      </details>
      <details class="brief-details"><summary>Additional company research and technical context</summary>
      <h3>Digital-native qualification</h3>
      ${pill(c.digital_native || "unresearched")}
      <p>
        ${esc(c.digital_native_reason ||
          "Research not yet completed.")}
      </p>

      <h3>Company overview</h3>
      <p>${esc(c.summary || "No research available yet.")}</p>
      <h3>Growth signals</h3>
      ${listHtml(c.growth_signals)}

      <h3>Technical signals</h3>
      ${listHtml(c.technical_signals)}

      <h3>Hiring &amp; technology signals</h3>
      <p class="meta">Employer-specific job postings are hiring indicators, not proof that listed technologies are deployed. Dates are shown only when stated in the source.</p>
      ${hiring.length ? hiring.map(h => `
        <div class="opportunity">
          <strong>${esc(h.role)}</strong>
          <p class="meta">Posted: ${esc(verifiedPostingDate(h.posted_date,h.evidence,sources) || 'Not verified')} · Source confidence: ${esc(h.confidence)}</p>
          <p>Technologies mentioned: ${esc((h.technologies || []).join(', ') || 'None specified')}</p>
          <p class="meta">Evidence: ${esc(h.evidence)}</p>
          <p>Discovery angle: ${esc(h.relevance || 'Qualify the purpose of this hiring initiative.')}</p>
        </div>
      `).join('') : '<p class="meta">No verified employer-specific hiring signals found in the research sources.</p>'}

      </details>
\n      <details class="brief-details"><summary>Detailed research &amp; TAS · ${formatTas(tasTableValue(c))}/yr scenario</summary>
      ${pillars.map(p => {
        const matches = opportunities.filter(o => o.pillar === p);
        return '<div class="brief-signal"><strong>' + esc(p || 'Unclassified') + '</strong>' +
          (matches.length ? matches.map(o =>
            '<p><strong>Research signal:</strong> ' + cite(o.signal || o.evidence) + '</p>' +
            '<p><strong>Why it matters:</strong> ' + cite(o.implication || "Not established") + '</p>' +
            '<p><strong>Hypothesis:</strong> ' + cite(o.hypothesis) + '</p>' +
            '<p><strong>Potential fit:</strong> ' + esc(o.product_fit || "Not established") + '</p>' +
            '<p><strong>What we do not know:</strong> ' + esc(o.limitations || "Not established") + '</p>' +
            (o.initiative ? '<p><strong>Initiative:</strong> ' + cite(o.initiative) + '</p>' : '') +
            (o.timing ? '<p><strong>Timing:</strong> ' + cite(o.timing) + '</p>' : '') +
            (o.success_metric ? '<p><strong>Success measure:</strong> ' + cite(o.success_metric) + '</p>' : '') +
            '<p><strong>Who to approach:</strong> ' + esc(o.stakeholder || "Not established") + '</p>' +
            '<p><strong>Discovery:</strong> ' + esc(o.discovery_question || "Not established") + '</p>' +
            '<p><strong>Outreach example:</strong> ' + esc(o.outreach || "Not established") + '</p>' +
            '<div class="meta">Evidence: ' + cite(o.evidence) + ' · ' + esc(o.confidence || "unknown") + ' confidence</div>'
          ).join("") : '<p class="meta">No specific evidenced opportunity.</p>') + '</div>';
      }).join("")}
      <details><summary>Commercial sizing assumptions and revenue evidence</summary>${facts.revenue.map(x=>'<p>'+cite(x.ref)+' '+esc(x.value)+' · '+esc(x.basis)+' · '+esc(x.source)+' · '+esc(x.reliability)+'</p>').join("")}${tasSection(c)}</details>
      </details>
      <details class="brief-details" id="research-sources"><summary>Sources and excerpts (${sources.length})</summary>
      <p class="meta">Numbered citations link to the corresponding source excerpt. Open the original page to verify context.</p>
      ${sources.map((s, i) => {
        const u = validLink(s.url);
        return `
          <div class="source" id="source-${i + 1}">
            ${u
              ? `<a href="${esc(u)}"
                    target="_blank"
                    rel="noopener noreferrer">
                   [S${i + 1}] ${esc(s.title || u)} ↗
                 </a>`
              : `[S${i + 1}] ${esc(s.title)}`}
            <p>${esc(s.snippet)}</p>
          </div>
        `;
      }).join("") || "<p>No sources yet.</p>"}

      </details>
      <p class="meta">
        Research confidence:
        ${esc(c.confidence || "not assessed")}
        · Last researched:
        ${esc(c.researched_at || "never")}
      </p>

      ${c.error
        ? `<p class="info">Last error: ${esc(c.error)}</p>`
        : ""}

      <div class="info">
        AI-generated research is a starting point.
        Verify cited pages and do not present
        hypotheses as confirmed customer problems.
      </div>
    `;

    {
      const out=$("buyerSignalsOutput"),button=$("buyerSignals"),url="/api/research/"+encodeURIComponent(id)+"/buyer-signals";
      const load=async()=>{
        if(!out.isConnected)return;
        try{
          const data=await api(url);
          if(!out.isConnected)return;
          button.disabled=["queued","running"].includes(data.status);
          if(button.disabled){out.textContent="Buyer signals "+data.status+" — you can leave this page.";setTimeout(load,3000);return;}
          if(data.status==="idle"){out.textContent="No buyer signal analysis has been run yet. Click Run buyer signals.";return;}
          if(data.status==="failed"){out.textContent="Signal extraction failed: "+(data.error||"Unknown error");return;}
          if(data.status!=="complete"||!Array.isArray(data.signals)||!Number.isFinite(data.source_count)){out.textContent="Unexpected buyer signal response. Refresh after staging deployment; no completed analysis was returned.";return;}
        out.innerHTML='<p class="meta">Evidence snapshot: '+esc(data.researched_at||"Unknown")+' · '+esc(data.source_count)+' sources · '+esc(data.method)+'</p>'+
          (Array.isArray(data.criteria)?'<p><strong>Observed strategic fit: '+esc(data.fit_score)+' / 18</strong> — based on surfaced signals, not buying intent or territory rank.</p><p class="meta">'+data.criteria.map(x=>esc(({platform:"Product → platform",realtime:"Real-time AI",data:"Data-intensive AI",enterprise:"Enterprise AI",agents:"Agent orchestration",distributed:"Distributed infrastructure"})[x.key]||x.key)+': '+esc(x.score)+'/3').join(' · ')+'</p>':'')+
          (data.signals||[]).map((signal,i)=>'<div class="brief-signal"><strong>'+ (i+1)+'. '+esc(signal.type)+'</strong><p><strong>'+esc(signal.development)+'</strong></p><p><a href="'+esc(signal.url)+'" target="_blank" rel="noopener noreferrer">'+esc(signal.title||signal.url)+'</a> · '+esc(signal.date||"Date not verified")+'</p><p>'+esc(signal.excerpt)+'</p><p class="meta">Potential buying window: '+esc(signal.question)+'</p></div>').join("")+
          (!(data.signals||[]).length?'<p>No matching excerpts in saved evidence. This does not establish absence of buying signals.</p>':'');

        }catch(e){out.textContent="Unable to load signals: "+e.message;button.disabled=false;}
      };
      button.onclick=async()=>{button.disabled=true;out.textContent="Submitting signal extraction…";try{await api(url,{method:"POST"});await load();}catch(e){out.textContent=e.message;button.disabled=false;}};
      void load();
    }
    wireTas();
    const reportRoot = $("detailContent");
    const exportFeedback = message => { const el = $("exportFeedback"); if (el) el.textContent = message; };
    const fullResearchText = (includeRaw = false) => {
      const clone = reportRoot.cloneNode(true);
      clone.removeAttribute("id");
      clone.querySelectorAll("details").forEach(el => { el.open = true; });
      clone.querySelectorAll("a[href]").forEach(el => {
        const href = el.getAttribute("href");
        if (/^https?:\/\//i.test(href)) el.append(document.createTextNode(" (" + href + ")"));
      });
      clone.querySelectorAll("input, select, textarea").forEach(el => {
        el.replaceWith(document.createTextNode(el.value || ""));
      });
      clone.querySelectorAll(".research-export-tools, button, #exportFeedback, #researchFeedback").forEach(el => el.remove());
      clone.style.cssText = "position:fixed;left:-100000px;top:0;width:900px;display:block;";
      document.body.appendChild(clone);
      try {
        return c.name + "\nRESEARCH REPORT\n\n" + clone.innerText.trim() +
          (includeRaw ? "\n\n--- COMPLETE SAVED RESEARCH DATA (JSON) ---\n" + JSON.stringify(c, null, 2) : "");
      } finally { clone.remove(); }
    };
    $("copyFullResearch").onclick = async () => {
      const value = fullResearchText();
      try {
        await navigator.clipboard.writeText(value);
        exportFeedback("Readable research copied, including collapsed sections and sources. Raw JSON is available in the text export.");
      } catch {
        const field = document.createElement("textarea");
        field.value = value;
        field.setAttribute("aria-label", "Full research text");
        field.style.cssText = "width:100%;min-height:180px;";
        $("exportFeedback").after(field);
        field.focus(); field.select();
        exportFeedback("Clipboard unavailable. Press Ctrl+C (or Cmd+C) to copy the selected full report.");
      }
    };
    $("downloadFullResearch").onclick = () => {
      const url = URL.createObjectURL(new Blob([fullResearchText(true)], {type:"text/plain;charset=utf-8"}));
      const a = document.createElement("a");
      a.href = url; a.download = c.name.replace(/[^a-z0-9_-]+/gi, "-") + "-research.txt";
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      exportFeedback("Full research export prepared.");
    };
    $("expandResearch").onclick = () => reportRoot.querySelectorAll("details").forEach(el => { el.open = true; });
    $("collapseResearch").onclick = () => reportRoot.querySelectorAll("details").forEach(el => { el.open = false; });
    $("reloadResearch").onclick = () => detail(id, true);
    const button = $("researchOne");
    const feedback = message => { const el = $("researchFeedback"); if (el) el.textContent = message; };

    const benchmarkButton = $("loadBenchmark");
    if (benchmarkButton) benchmarkButton.onclick = async () => {
      const output = $("benchmarkResults");
      try {
        const data = await api("/api/research/"+encodeURIComponent(id)+"/benchmark");
        if(currentCompanyId!==id || !output.isConnected) return;
        const models=$("analysisModel"), dossiers=$("analysisDossier");
        models.innerHTML='<option value="">Configured default</option>'+data.models.map(m=>'<option value="'+esc(m)+'">'+esc(m)+'</option>').join("");
        const snapshots=data.runs.filter(r=>r.has_dossier);
        dossiers.innerHTML='<option value="">Latest saved evidence</option>'+snapshots.map(r=>'<option value="'+esc(r.run_id)+'">'+esc(r.analyzed_at||r.created_at)+' · '+esc(r.analyst_model)+'</option>').join("");
        output.innerHTML='<p>Choose the same evidence snapshot for each comparison. No new searches.</p>'+data.runs.map(r=>'<details><summary>'+esc(r.analyst_model)+' · '+esc(r.stage)+' · Quality '+esc(r.quality?.score??"unscored")+'</summary><p>Snapshot '+esc(r.dossier_run_id)+' · References '+(r.use_references?"on":"off")+'</p><pre style="white-space:pre-wrap">'+esc(JSON.stringify({method:r.method,evaluator:r.evaluator_model,stages:r.usage?.reasoning_usage,versions:r.version_usage,findings:r.usage?.reasoning_ledgers,perspectives:r.usage?.perspective_notes},null,2))+'</pre></details>').join("");
      } catch(e) { output.textContent=e.message; }
    };
    if (button && !button.disabled) {
      const submitResearch = async (replay) => {
        if (activeResearchRequests.has(id)) return;
        activeResearchRequests.add(id);
        const replayButton = $("reanalyze");
        if (replayButton) replayButton.disabled = true;
        button.disabled = true;
        button.textContent = "Queuing research…";
        feedback(replay ? "Submitting saved-evidence analysis…" : "Submitting research request…");
        try {
          const opts = {method:"POST"};
          if (replay) {
            const model = $("analysisModel").value.trim();
            const dossier = $("analysisDossier").value;
            opts.body = JSON.stringify({...(model ? {analyst_model:model} : {}), ...(dossier ? {dossier_run_id:dossier} : {}), use_references:$("analysisReferences").checked});
          }
          const result = await api("/api/research/" + encodeURIComponent(id) + (replay ? "/reanalyze" : ""), opts);
          const already = result.status === "already_queued";
          const message = already ? "Research is already queued or running. No extra click needed." : "Research queued. Waiting for the updated report…";
          feedback(message);
          button.textContent = "⏳ Research queued";
          notice(message);
          // Poll the actual persisted status rather than re-rendering the stale
          // completed brief immediately (which previously re-enabled Refresh).
          let sawActive = !already;
          for (let attempt=0;attempt<90;attempt++) {
            await new Promise(resolve=>setTimeout(resolve,4000));
            if (currentCompanyId !== id) { activeResearchRequests.delete(id); return; }
            let latest;
            try { latest = await api("/api/companies/"+encodeURIComponent(id)); }
            catch (pollError) { feedback("Research submitted; status check failed: "+pollError.message); continue; }
            if (latest.status === "queued" || latest.status === "running" || latest.status === "pending") {
              sawActive = true;
              feedback("Current stage · " + (latest.stage || latest.status).replace(/_/g," "));
              button.textContent = "⏳ Research "+latest.status;
              continue;
            }
            if (latest.status === "failed") {
              feedback("Research failed: "+(latest.error||"Unknown error"));
              activeResearchRequests.delete(id);
              if (replayButton) replayButton.disabled = false;
              button.disabled=false;
              button.textContent="↻ Retry research";
              return;
            }
            if (latest.status === "complete" && latest.error) {
              activeResearchRequests.delete(id);
              await detail(id,true);
              notice(latest.error);
              return;
            }
            if (latest.status === "complete" && (sawActive || latest.researched_at !== c.researched_at)) {
              feedback("Updated research is ready.");
              activeResearchRequests.delete(id);
              await load();
              button.textContent = "Updated report ready";
              feedback("Updated research is ready. Click Reload saved report when you finish reading or copying.");
              return;
            }
          }
          feedback("Research request accepted but still processing. You can close this brief and return later; no repeated clicks are needed.");
          activeResearchRequests.delete(id);
          button.textContent="⏳ Check back later";
        } catch (e) {
          const message = /Unauthorized/i.test(e.message)
            ? "Refresh requires an admin token. Close this brief, select Set admin token, enter the configured ADMIN_TOKEN, then try again."
            : "Could not queue research: " + e.message;
          feedback(message);
          notice(message);
          activeResearchRequests.delete(id);
          if (replayButton) replayButton.disabled = false;
          button.disabled=false;
          button.textContent=researchButtonText(c.status);
        }
      };
      button.onclick = () => submitResearch(false);
      if ($("reanalyze")) $("reanalyze").onclick = () => submitResearch(true);
    }

    if ($("versionHistory")) $("versionHistory").onclick = async () => {
      const output = $("versionOutput");
      try {
        const data = await api("/api/research/" + encodeURIComponent(id) + "/versions");
        if (currentCompanyId !== id) return;
        output.innerHTML = data.runs.map((run,i) => `<details ${i===0?"open":""}><summary>${esc(run.created_at)} · ${esc(run.stage)}</summary>
          ${i===0 && run.stage==="Failed" && ["quota","budget"].includes(run.usage?.stopped?.reason)?`<button data-resume="${esc(run.run_id)}">Resume saved checkpoint</button>`:""}
          ${run.usage?.calls?.length ? '<p>Run tokens reported by provider · '+["input_tokens","output_tokens"].map(k=>k.replace("_tokens","")+" "+run.usage.calls.reduce((n,c)=>n+(c[k]??0),0).toLocaleString()).join(" · ")+" · Calls missing usage: "+run.usage.calls.filter(c=>c.input_tokens==null||c.output_tokens==null).length+"</p>" : ""}
          ${Object.keys(run.usage?.perspective_notes||{}).length ? `<details open><summary>Saved commercial reasoning — no inference required</summary>${Object.entries(run.usage.perspective_notes).map(([stage,note])=>`<h4>${esc(stage)}</h4><pre style="white-space:pre-wrap;overflow-wrap:anywhere">${esc(note)}</pre>`).join("")}</details>` : ""}
          ${run.versions.map(v => {
            const published=run.stage==="Final report" && run.quality?.selected_version===v.version;
            const label=v.evaluation?.passed?"Passed":v.evaluation?.status==="evaluated"?"Below quality threshold":v.evaluation?.error||"Pending review";
            const calls=[...Object.values(run.usage?.reasoning_usage||{}),v.usage?.analyst,v.usage?.initial_evaluator_usage,v.usage?.evaluator].filter(Boolean);
            const tokens=key=>calls.some(call=>Number.isFinite(call[key]))?calls.reduce((n,call)=>n+(call[key]||0),0).toLocaleString():"Unavailable";
            return `<details><summary>Candidate ${esc(v.version)} · Analysis saved · ${esc(label)} · ${published?"Published":"Unpublished"}</summary>
              <p>Reported synthesis and review tokens · Input ${tokens("input_tokens")} · Output ${tokens("output_tokens")}</p>
              ${!v.report?.validation_issues?.length && !v.evaluation?.passed && ["Final report","Failed"].includes(run.stage) && !["queued","running"].includes(c.status)?`<button data-review="${esc(run.run_id)}" data-version="${esc(v.version)}">Retry evaluation only</button>`:""}
              ${v.report?.validation_issues?.length?`<button data-recovery="${esc(run.run_id)}" data-version="${esc(v.version)}">Inspect citation recovery</button><pre></pre>`:""}
              <pre style="white-space:pre-wrap">${esc(JSON.stringify({report:v.report,evaluation:v.evaluation,inference:v.usage},null,2))}</pre></details>`;
          }).join("")}</details>`).join("") || "No saved analysis versions.";
        for(const button of output.querySelectorAll("[data-recovery]")) button.onclick=async()=>{
          try {
            const data=await api("/api/research/"+encodeURIComponent(id)+"/versions/"+encodeURIComponent(button.dataset.recovery)+"/"+button.dataset.version+"/recovery");
            button.nextElementSibling.textContent=JSON.stringify(data,null,2);
          } catch(err) {notice(err.message);}
        };
        for(const button of output.querySelectorAll("[data-review],[data-resume]")) button.onclick=async()=>{
          button.disabled=true;
          try {
            const action=button.dataset.resume?"/runs/"+encodeURIComponent(button.dataset.resume)+"/resume":
              "/versions/"+encodeURIComponent(button.dataset.review)+"/"+button.dataset.version+"/evaluate";
            await api("/api/research/"+encodeURIComponent(id)+action,{method:"POST"});
            button.textContent=button.dataset.resume?"Checkpoint queued":"Evaluation queued";
          } catch(err) {button.disabled=false;notice(err.message);}
        };
      } catch (error) { output.textContent = error.message; }
    };
    if (!silent && c.status === "failed" && c.error) {
      notice("Research failed: " + c.error);
    }

  } catch (e) {
    if (!silent) notice(e.message);
  }
}

// --------------------------------------------------
// AUTOMATIC STATUS REFRESH
// --------------------------------------------------

async function refreshStatus() {
  if (refreshBusy) return;

  refreshBusy = true;

  try {
    const updates=await api("/api/research-status");
    const prior=new Map(companies.map(c=>[c.id,c]));
    const changed=updates.filter(r=>{
      const c=prior.get(r.company_id);
      return !c || c.status!==r.status || c.stage!==r.stage || c.analyzed_at!==r.analyzed_at || c.error!==r.error;
    });
    if(!changed.length) return;
    await load();
    const id=currentCompanyId;
    if(id && !$("overlay").classList.contains("hidden") && changed.some(r=>r.company_id===id)) {
      const historyOpen=!!$("versionOutput")?.children.length;
      await detail(id,true);
      if(historyOpen && currentCompanyId===id) $("versionHistory")?.click();
    }
  } finally {
    refreshBusy = false;
  }
}

// Refresh status every 15 seconds.
setInterval(() => {
  if (!document.hidden) {
    refreshStatus().catch(e => {
      console.warn("Status refresh failed:", e);
    });
  }
}, 15000);

// --------------------------------------------------
// CSV IMPORT
// --------------------------------------------------

function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = "";
  let quoted = false;

  for (let i = 0; i < text.length; i++) {
    const c = text[i];

    if (c === '"') {
      if (quoted && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else {
        quoted = !quoted;
      }
    } else if (c === "," && !quoted) {
      row.push(cell);
      cell = "";
    } else if ((c === "\n" || c === "\r") && !quoted) {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell);
      if (row.some(x => x.trim())) rows.push(row);
      row = [];
      cell = "";
    } else {
      cell += c;
    }
  }

  row.push(cell);
  if (row.some(x => x.trim())) rows.push(row);

  const heads = (rows.shift() || []).map(h =>
    h.replace(/^\uFEFF/, "")
      .trim()
      .toLowerCase()
      .replace(/\s+/g, "_")
  );

  return rows.map(r =>
    Object.fromEntries(
      heads.map((h, i) => [h, r[i] || ""])
    )
  );
}

async function importData(text) {
  const data = parseCsv(text).map(r => ({
    name: r.name || r.company_name || "",
    website: r.website || "",
    description: r.description || "",
    crunchbase_url: r.crunchbase_url || "",
    employees: r.employees || r.employee_range || "",
    funding_usd:
      r.funding_usd || r.total_funding_usd || "",
    growth_score: r.growth_score || "",
    sector: r.sector || "",
    last_funding_date: r.last_funding_date || "",
    growth_score_tier: r.growth_score_tier || "",
    growth_prediction: r.growth_prediction || ""
  }));

  if (!data.length) {
    throw Error("CSV is empty");
  }

  // Import in chunks of up to 500 companies.
  let imported = 0;

  for (let i = 0; i < data.length; i += 500) {
    const chunk = data.slice(i, i + 500);
    const result = await api("/api/import", {
      method: "POST",
      body: JSON.stringify(chunk)
    });
    imported += result.imported;
  }

  notice(
    `Imported ${imported} companies. ` +
    "Select the companies you want to research, then click Research selected."
  );

  await load();
}

// --------------------------------------------------
// BUTTONS
// --------------------------------------------------

$("settingsBtn").onclick = () => {
  const s = prompt(
    "Enter your FlareFinder ADMIN_TOKEN (stored only for this browser tab):",
    token
  );

  if (s !== null) {
    token = s.trim();
    sessionStorage.setItem("flarefinder-admin", token);

    notice(
      token
        ? "Admin token set for this tab."
        : "Admin token cleared."
    );
  }
};

$("csvInput").onchange = async e => {
  const file = e.target.files[0];
  if (!file) return;

  try {
    await importData(await file.text());
  } catch (err) {
    notice(err.message);
  }

  e.target.value = "";
};

$("sampleBtn").onclick = async () => {
  try {
    const response = await fetch("/sample-companies.csv");
    if (!response.ok) {
      throw Error("Sample file missing");
    }
    await importData(await response.text());
  } catch (e) {
    notice(e.message);
  }
};

$("territoryBtn").onclick = async () => {
  const btn = $("territoryBtn");
  btn.disabled = true;
  try {
    const result = await api("/api/territory/import", {method:"POST"});
    $("cohortFilter").value = "active";
    selectedCompanies.clear(); updateSelectionLabel();
    await load();
    notice(`Selected cohort: ${result.selected} accounts; ${result.added} added, ${result.existing} already present. Existing research retained. No research was queued.`);
  } catch (e) { notice(e.message); }
  finally { btn.disabled = false; }
};

$("crunchbaseBtn").onclick = async () => {
  try {
    const response = await fetch("/crunchbase-companies.csv");
    if (!response.ok) {
      throw Error("Bundled CSV missing");
    }
    await importData(await response.text());
  } catch (e) {
    notice(e.message);
  }
};

$("selectVisibleBtn").onclick = () => {
  for (const c of visibleResearchCandidates()) selectedCompanies.add(c.id);
  render();
  updateSelectionLabel();
  notice(selectedCompanies.size + " companies selected. Click Research selected to queue them in batches.");
};
$("clearSelectionBtn").onclick = () => {
  selectedCompanies.clear();
  render();
  updateSelectionLabel();
};
$("batchBtn").onclick = async () => {
  const ids = [...selectedCompanies];
  if (!ids.length) { notice("Select companies or click Select visible unresearched first."); return; }
  const button = $("batchBtn");
  button.disabled = true;
  let queued = 0, submitted = 0;
  try {
    for (let i = 0; i < ids.length; i += 10) {
      const chunk = ids.slice(i, i + 10);
      const result = await api("/api/research/selected", {
        method: "POST", body: JSON.stringify({ids:chunk})
      });
      queued += result.queued || 0;
      submitted += chunk.length;
      for (const id of chunk) selectedCompanies.delete(id);
      updateSelectionLabel();
      notice("Submitted " + submitted + "/" + ids.length + " accounts; " + queued + " newly queued. Research runs in the background.");
    }
    notice("Submitted " + submitted + " accounts; " + queued + " newly queued. Research runs in the background (up to 3 concurrently).");
    await load();
  } catch (e) {
    notice("Batch stopped after " + submitted + "/" + ids.length + " submissions: " + e.message + ". Remaining selection is preserved; retry when ready.");
    await load();
  } finally {
    button.disabled = false;
    updateSelectionLabel();
  }
};

$("clearQueueBtn").onclick = async () => {
  if (!confirm("Clear ALL pending research requests? Running and completed research will be preserved.")) return;
  try {
    const result = await api("/api/research/clear-pending", {method:"POST"});
    notice(result.cleared + " pending research requests cleared. Running and completed research preserved.");
    await load();
  } catch (e) { notice(e.message); }
};

function closeDetail() {
  currentCompanyId = null;
  detailRequestId++;
  $("overlay").classList.add("hidden");
}

$("closeBtn").onclick = closeDetail;

$("overlay").onclick = e => {
  if (e.target === $("overlay")) {
    closeDetail();
  }
};

["search", "nativeFilter", "statusFilter", "tierFilter", "cohortFilter"].forEach(id => {
  $(id).addEventListener(
    id === "search" ? "input" : "change",
    render
  );
});

load();
