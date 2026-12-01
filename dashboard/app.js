"use strict";
const { rows, validation: v, as_of, watchlist_size } = window.RADAR;
const $ = (id) => document.getElementById(id);
const esc = (s) =>
  String(s ?? "Unknown").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const cash = (n) =>
  new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    notation: "compact",
    maximumFractionDigits: 2,
  }).format(n);
const percent = (n) => (n * 100).toFixed(1) + "%";
const factor = (n) => (n == null ? "unavailable" : n.toFixed(2) + "×");
const names = [
  "Watchlist",
  "Discovery",
  "Recorded token",
  "Structural review",
  "All",
];
const counts = Object.fromEntries(
  names.map((k) => [
    k,
    k === "All" ? rows.length : rows.filter((r) => r.lane === k).length,
  ]),
);
let lane = "Watchlist",
  page = 0;
$("stamp").textContent = "DefiLlama  /  " + as_of + " UTC";
const metric = (a, b) =>
  '<div class="metric"><strong>' + a + "</strong><span>" + b + "</span></div>";
$("kpi").innerHTML =
  metric(rows.length, "Snapshot protocols ranked") +
  metric(
    counts.Watchlist + " / " + watchlist_size,
    "Official watchlist covered",
  ) +
  metric(v.sample, "Positive market-cap labels") +
  metric(factor(v.auditFactor), "Independent audit · median error factor");
for (const [id, values] of [
  ["category", rows.map((r) => r.category ?? "Unknown")],
  ["chain", rows.flatMap((r) => r.chains)],
]) {
  $(id).add(
    new Option("All " + (id === "chain" ? "chains" : "categories"), ""),
  );
  for (const x of [...new Set(values)].sort()) $(id).add(new Option(x, x));
}
function render() {
  $("lanes").innerHTML = names
    .map(
      (k) =>
        '<button aria-pressed="' +
        (lane === k) +
        '">' +
        k +
        "<b>" +
        counts[k] +
        "</b></button>",
    )
    .join("");
  [...$("lanes").children].forEach(
    (b, i) =>
      (b.onclick = () => {
        lane = names[i];
        page = 0;
        render();
      }),
  );
  const q = $("query").value.trim().toLowerCase();
  const hits = rows.filter(
    (r) =>
      (lane === "All" || r.lane === lane) &&
      (!q || (r.name + " " + r.slug).toLowerCase().includes(q)) &&
      (!$("category").value ||
        $("category").value === (r.category ?? "Unknown")) &&
      (!$("chain").value || r.chains.includes($("chain").value)) &&
      r.tvl_usd >= Number($("size").value),
  );
  const score = (r) =>
    ({
      value: r.implied_value_usd,
      growth: r.change_7d ?? -Infinity,
      peer: r.prevalence,
      hour: r.budget.default_net_per_hour ?? -Infinity,
      tvl: r.tvl_usd,
    })[$("sort").value];
  hits.sort((a, b) => score(b) - score(a) || a.rank - b.rank);
  $("count").textContent = hits.length + " matching protocols";
  $("list").innerHTML =
    hits
      .slice(page * 20, page * 20 + 20)
      .map(
        (r) =>
          "<tr><td>#" +
          r.rank +
          '</td><td><a href="#' +
          encodeURIComponent(r.slug) +
          '">' +
          esc(r.name) +
          '</a><span class="sub">' +
          esc(r.category) +
          " · " +
          esc(r.chains[0] ?? "Unspecified chain") +
          "</span></td><td>" +
          cash(r.tvl_usd) +
          '</td><td class="' +
          (r.change_7d < 0 ? "down" : "up") +
          '">' +
          (r.change_7d == null
            ? "—"
            : (r.change_7d > 0 ? "+" : "") + r.change_7d.toFixed(1) + "%") +
          '</td><td class="value">' +
          cash(r.implied_value_usd) +
          '<span class="sub">' +
          (r.observed ? "Observed cap" : "Modeled cap") +
          '</span></td><td><span class="mark"><i style="width:' +
          percent(r.prevalence) +
          '"></i></span>' +
          percent(r.prevalence) +
          "</td><td>" +
          (r.budget.default_net_per_hour == null
            ? "—"
            : r.budget.default_net_per_hour.toFixed(2)) +
          '</td><td><span class="tag">' +
          esc(r.lane) +
          "</span></td></tr>",
      )
      .join("") ||
    '<tr><td colspan="8">No matches. Clear a filter or choose All lanes.</td></tr>';
  $("prev").disabled = !page;
  $("next").disabled = (page + 1) * 20 >= hits.length;
  $("page").textContent = hits.length
    ? "Page " + (page + 1) + " of " + Math.ceil(hits.length / 20)
    : "0 results";
}
for (const id of ["query", "category", "chain", "size", "sort"])
  $(id).oninput = () => {
    page = 0;
    render();
  };
$("prev").onclick = () => {
  page--;
  render();
};
$("next").onclick = () => {
  page++;
  render();
};
function showAudit() {
  const panel = $("research");
  panel.hidden = !panel.hidden;
  $("audit").textContent = panel.hidden ? "Model audit >" : "Close audit ×";
  panel.innerHTML =
    "<h2>Model audit</h2><p>Positive recorded market cap is the target. A token-identity hash reserves two selection folds (" +
    v.foldSizes.slice(0, 2).join(" and ") +
    ") and an untouched audit fold (" +
    v.foldSizes[2] +
    "). Lower median multiplicative error wins. A candidate must beat the global baseline on both selection folds.</p><table><thead><tr><th>Model</th><th>Fold A</th><th>Fold B</th></tr></thead><tbody>" +
    v.trials
      .map(
        (t) =>
          "<tr><td>" +
          esc(t.spec.name) +
          (t.spec.name === v.selected.name ? " · selected" : "") +
          "</td>" +
          t.scores
            .map(
              (x) => "<td>" + factor(x === null ? null : Math.exp(x)) + "</td>",
            )
            .join("") +
          "</tr>",
      )
      .join("") +
    "</tbody></table><h3>Independent check · " +
    factor(v.auditFactor) +
    " vs " +
    factor(v.baselineAudit) +
    " baseline</h3><p>Final coefficients use all " +
    v.sample +
    " priced records. This measures cross-sectional cap error among priced tokens. Missing prices, correlated protocols and the TVL inclusion floor limit transfer to unlaunched projects. Listing age measures time tracked. Launch dates, FDV, claim eligibility and rewards are absent.</p>";
}
$("audit").onclick = showAudit;
function detail() {
  const r = rows.find(
    (x) => "#" + encodeURIComponent(x.slug) === location.hash,
  );
  if (!r) {
    if ($("detail").open) $("detail").close();
    return;
  }
  const b = r.budget;
  const fact = (x, y) =>
    '<div><span class="sub">' + x + "</span><b>" + y + "</b></div>";
  $("record").innerHTML =
    '<span class="tag">' +
    esc(r.lane) +
    " · global rank " +
    r.rank +
    "</span><h2>" +
    esc(r.name) +
    "</h2><p>" +
    esc(r.category) +
    " · " +
    esc(r.chains.join(", ") || "Chain unknown") +
    '</p><div class="facts">' +
    fact(
      r.observed ? "Observed market cap" : "Modeled market cap",
      cash(r.implied_value_usd),
    ) +
    fact("TVL", cash(r.tvl_usd)) +
    fact("Same-cohort token share", percent(r.prevalence)) +
    "</div><h3>Valuation evidence</h3><p>" +
    (r.observed
      ? "Positive market cap reported in the snapshot. "
      : "Estimated from " + esc(v.selected.name) + ". ") +
    "Peer model: $" +
    Math.round(r.model.coefficient).toLocaleString("en-US") +
    " × (TVL / $1M)<sup>" +
    v.selected.exponent +
    "</sup> × " +
    r.model.activity.toFixed(3) +
    " activity. Category weight " +
    percent(r.model.weight) +
    " across " +
    r.model.peers +
    " priced peers. Tracked " +
    (r.age == null ? "unknown duration" : r.age + " days") +
    "; 7d TVL change " +
    (r.change_7d == null ? "unreported" : r.change_7d.toFixed(2) + "%") +
    ".</p><p>" +
    r.recorded +
    " of " +
    r.group +
    " other category / age peers record a token; six global-prior pseudo-observations smooth this share. It describes token presence on the snapshot date. Future launch timing is unknown.</p><h3>Farm decision · " +
    (b.capital ? "conditional trial" : "research only") +
    "</h3>" +
    (b.capital
      ? "<p>$" +
        b.capital +
        " principal · $" +
        b.fees +
        " round-trip fee and slippage budget · $" +
        b.carry +
        " carry · " +
        b.minutes +
        " active minutes over " +
        b.days +
        ' days.</p><label>Hypothetical award $ <input id="award" type="number" min="0" value="100"></label><label>Eligibility if launched % <input id="elig" type="number" min="0" max="100" value="25"></label><p class="result" id="result"></p>'
      : '<p class="result">$0 deployment · 10 minutes of research · no launch-farm return modeled.</p>') +
    "<ol>" +
    r.farm_steps.map((s) => "<li>" + esc(s) + "</li>").join("") +
    "</ol>";
  if (b.capital) {
    function update() {
      const a = $("award").valueAsNumber,
        e = $("elig").valueAsNumber;
      if (
        !Number.isFinite(a) ||
        !Number.isFinite(e) ||
        a < 0 ||
        e < 0 ||
        e > 100
      ) {
        $("result").textContent =
          "Enter a nonnegative award and eligibility from 0–100%.";
        return;
      }
      const probability = (r.prevalence * e) / 100,
        net = a * probability - b.cost;
      $("result").textContent =
        "Scenario: " +
        (net >= 0 ? "review terms" : "skip at these inputs") +
        " · $" +
        (net / (b.minutes / 60)).toFixed(2) +
        "/active hour · break-even award " +
        (probability
          ? "$" + (b.cost / probability).toFixed(2)
          : "unreachable") +
        ". Uses peer share as a hypothetical launch rate; no award means a $" +
        b.cost +
        " budget loss before principal risk.";
    }
    $("award").oninput = $("elig").oninput = update;
    update();
  }
  if (!$("detail").open) $("detail").showModal();
  $("detail").scrollTop = 0;
}
$("detail").onclose = () => {
  if (location.hash)
    history.replaceState(null, "", location.href.split("#")[0]);
};
$("close").onclick = () => $("detail").close();
window.addEventListener("hashchange", detail);
render();
detail();
