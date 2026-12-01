// Token Radar dashboard. Reads window.RADAR (written beside this page by
// main.ts) and renders the ranked board, the filters, the protocol sheet and
// the model audit. No network: every number on screen comes from the data.

(function () {
  var D = window.RADAR;
  if (!D || !D.rows) return;
  var rows = D.rows;
  var validation = D.validation || {};

  var state = {
    lane: "Watchlist",
    q: "",
    cat: "",
    chain: "",
    tvl: "",
    sort: "value",
  };
  var current = null;

  function $(id) { return document.getElementById(id); }

  function money(v) {
    if (v === null || v === undefined) return "—";
    var abs = Math.abs(v);
    if (abs >= 1e9) return "$" + (v / 1e9).toFixed(2) + "B";
    if (abs >= 1e6) return "$" + (v / 1e6).toFixed(2) + "M";
    if (abs >= 1e3) return "$" + (v / 1e3).toFixed(2) + "K";
    return "$" + Math.round(v);
  }

  function moneyFull(v) {
    if (v === null || v === undefined) return "—";
    return "$" + Math.round(v).toLocaleString("en-US");
  }

  function pct(v) {
    if (v === null || v === undefined) return "—";
    return (v * 100).toFixed(1) + "%";
  }

  function changeText(v) {
    if (v === null || v === undefined) return "—";
    var sign = v > 0 ? "+" : "";
    return sign + v.toFixed(1) + "%";
  }

  function changeClass(v) {
    if (v === null || v === undefined) return "";
    return v >= 0 ? "up" : "down";
  }

  // Expected dollars per active hour at a reward and eligibility the reader
  // picks: peer share stands in for the chance a token ever appears.
  function hourly(row, reward, eligPct) {
    var b = row.budget;
    if (!b || !b.minutes) return null;
    var expected = row.prevalence * (eligPct / 100) * reward;
    return (expected - b.cost) / (b.minutes / 60);
  }

  function breakeven(row, eligPct) {
    var b = row.budget;
    if (!b || row.prevalence <= 0 || eligPct <= 0) return null;
    return b.cost / (row.prevalence * (eligPct / 100));
  }

  function laneCounts() {
    var counts = {};
    rows.forEach(function (r) {
      counts[r.lane] = (counts[r.lane] || 0) + 1;
    });
    return counts;
  }

  function renderKpis() {
    $("kTotal").textContent = rows.length.toLocaleString("en-US");
    $("kWatch").textContent = D.watchlistCovered + " / " + D.watchlistTotal;
    $("kPriced").textContent = D.priced;
    var audit = validation.audit;
    $("kAudit").textContent = audit ? audit.toFixed(2) + "×" : "—";
  }

  function renderLanes() {
    var counts = laneCounts();
    var order = ["Watchlist", "Discovery", "Recorded token", "Structural review"];
    var host = $("lanes");
    host.innerHTML = "";
    order.forEach(function (name) {
      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "lane" + (state.lane === name ? " on" : "");
      btn.setAttribute("role", "tab");
      btn.innerHTML = "";
      var label = document.createTextNode(name);
      var n = document.createElement("span");
      n.className = "n";
      n.textContent = counts[name] || 0;
      btn.appendChild(label);
      btn.appendChild(n);
      btn.addEventListener("click", function () {
        state.lane = name;
        renderLanes();
        renderTable();
      });
      host.appendChild(btn);
    });
    var all = document.createElement("button");
    all.type = "button";
    all.className = "lane" + (state.lane === "All" ? " on" : "");
    all.setAttribute("role", "tab");
    var allLabel = document.createTextNode("All");
    var allN = document.createElement("span");
    allN.className = "n";
    allN.textContent = rows.length;
    all.appendChild(allLabel);
    all.appendChild(allN);
    all.addEventListener("click", function () {
      state.lane = "All";
      renderLanes();
      renderTable();
    });
    host.appendChild(all);
  }

  function matches(row) {
    if (state.lane !== "All" && row.lane !== state.lane) return false;
    if (state.q) {
      var q = state.q.toLowerCase();
      if (
        row.name.toLowerCase().indexOf(q) === -1 &&
        row.slug.toLowerCase().indexOf(q) === -1
      ) return false;
    }
    if (state.cat && (row.category || "") !== state.cat) return false;
    if (state.chain && row.chains.indexOf(state.chain) === -1) return false;
    if (state.tvl === "big" && row.tvl_usd < 1e9) return false;
    if (state.tvl === "mid" && (row.tvl_usd < 1e8 || row.tvl_usd >= 1e9)) return false;
    if (state.tvl === "small" && row.tvl_usd >= 1e8) return false;
    return true;
  }

  function sorted(list) {
    var key = state.sort;
    var copy = list.slice();
    if (key === "tvl") copy.sort(function (a, b) { return b.tvl_usd - a.tvl_usd; });
    else if (key === "growth") copy.sort(function (a, b) { return (b.change_7d || 0) - (a.change_7d || 0); });
    else if (key === "share") copy.sort(function (a, b) { return b.prevalence - a.prevalence; });
    else if (key === "hour") copy.sort(function (a, b) { return (hourly(b, 100, 25) || -1e9) - (hourly(a, 100, 25) || -1e9); });
    else copy.sort(function (a, b) { return b.implied_value_usd - a.implied_value_usd; });
    return copy;
  }

  function rowHtml(r) {
    var h = hourly(r, 100, 25);
    var tr = document.createElement("tr");
    tr.dataset.slug = r.slug;
    var cells = [
      { text: "#" + r.rank, cls: "" },
      { html: true, cls: "prot" },
      { text: money(r.tvl_usd), cls: "num" },
      { text: changeText(r.change_7d), cls: "num " + changeClass(r.change_7d) },
      { html: true, cls: "val num" },
      { html: true, cls: "" },
      { text: h === null ? "—" : h.toFixed(2), cls: "num" },
      { html: true, cls: "" },
    ];
    cells.forEach(function (c, i) {
      var td = document.createElement("td");
      td.className = c.cls;
      if (c.html) {
        if (i === 1) {
          var b = document.createElement("b");
          b.textContent = r.name;
          var s = document.createElement("span");
          s.textContent = (r.category || "Uncategorized") + " · " + (r.chains[0] || "—");
          td.appendChild(b);
          td.appendChild(s);
        } else if (i === 4) {
          var v = document.createElement("b");
          v.textContent = moneyFull(r.implied_value_usd);
          var sub = document.createElement("span");
          sub.textContent = r.observed ? "Observed cap" : "Modeled cap";
          td.appendChild(v);
          td.appendChild(sub);
        } else if (i === 5) {
          var wrap = document.createElement("span");
          wrap.className = "share";
          var track = document.createElement("span");
          track.className = "track";
          var fill = document.createElement("span");
          fill.className = "fill";
          fill.style.width = Math.round(r.prevalence * 100) + "%";
          track.appendChild(fill);
          var txt = document.createTextNode(pct(r.prevalence));
          wrap.appendChild(track);
          wrap.appendChild(txt);
          td.appendChild(wrap);
        } else {
          var tag = document.createElement("span");
          tag.className = "tag";
          tag.textContent = r.lane;
          td.appendChild(tag);
        }
      } else {
        td.textContent = c.text;
      }
      tr.appendChild(td);
    });
    tr.addEventListener("click", function () { openSheet(r); });
    return tr;
  }

  function renderTable() {
    var list = sorted(rows.filter(matches));
    var body = $("rows");
    body.innerHTML = "";
    list.forEach(function (r) { body.appendChild(rowHtml(r)); });
    $("empty").hidden = list.length !== 0;
    $("matchCount").textContent = list.length + " matching protocols";
  }

  function fillFilters() {
    var cats = {};
    var chains = {};
    rows.forEach(function (r) {
      if (r.category) cats[r.category] = true;
      r.chains.forEach(function (c) { chains[c] = true; });
    });
    var catSel = $("fCat");
    Object.keys(cats).sort().forEach(function (c) {
      var o = document.createElement("option");
      o.value = c;
      o.textContent = c;
      catSel.appendChild(o);
    });
    var chainSel = $("fChain");
    Object.keys(chains).sort().forEach(function (c) {
      var o = document.createElement("option");
      o.value = c;
      o.textContent = c;
      chainSel.appendChild(o);
    });
  }

  function evidenceText(r) {
    var e = r.evidence;
    var bits = [];
    bits.push(
      "Estimated from the category scale model. Peer multiple " +
        e.multiple.toLocaleString("en-US") + " per $1M of TVL at exponent 0.5, " +
        "activity " + e.activity.toFixed(3) + ".",
    );
    bits.push(
      "Category weight " + Math.round(e.weight * 100) + "% across " +
        e.peers + " priced peer" + (e.peers === 1 ? "" : "s") + ".",
    );
    bits.push(
      "Tracked " + (r.age === null ? "an unknown number of" : r.age) +
        " days; 7d TVL change " + changeText(r.change_7d) + ".",
    );
    bits.push(
      Math.round(r.prevalence * 1000) / 10 + "% of same-category and age peers record a token; " +
        "six global-prior pseudo-observations smooth this share. It describes token presence on the snapshot date. Future launch timing is unknown.",
    );
    return bits.join(" ");
  }

  function farmText(r) {
    var b = r.budget;
    if (r.symbol !== null) {
      return "A token already trades, so there is no launch left to farm. The work below is verification only: ten minutes and no capital.";
    }
    return (
      "$" + b.capital + " principal · $" + b.fees.toFixed(2) +
      " round-trip fee and slippage budget · $" + b.carry.toFixed(2) +
      " carry · " + b.minutes + " active minutes over " + b.days + " days."
    );
  }

  function verdictText(r, reward, eligPct) {
    var b = r.budget;
    if (r.symbol !== null) {
      return "No launch to farm: verify the record instead. No award means a $0 budget loss before principal risk.";
    }
    var h = hourly(r, reward, eligPct);
    var be = breakeven(r, eligPct);
    var hTxt = h === null ? "—" : "$" + h.toFixed(2) + "/active hour";
    var beTxt = be === null ? "—" : "$" + be.toFixed(2);
    var loss = "$" + b.cost.toFixed(2);
    return (
      "Scenario: review terms · " + hTxt + " · break-even award " + beTxt +
      ". Uses peer share as a hypothetical launch rate; no award means a " +
      loss + " budget loss before principal risk."
    );
  }

  function renderSheet() {
    var r = current;
    if (!r) return;
    var reward = parseFloat($("inReward").value) || 0;
    var elig = parseFloat($("inElig").value) || 0;
    $("sheetCrumb").textContent = r.lane + " · global rank " + r.rank;
    $("sheetName").textContent = r.name;
    $("sheetMeta").textContent =
      (r.category || "Uncategorized") + " · " + r.chains.join(", ");
    $("statValLab").textContent = r.observed ? "Observed market cap" : "Modeled market cap";
    $("statVal").textContent = moneyFull(r.implied_value_usd);
    $("statTvl").textContent = money(r.tvl_usd);
    $("statShare").textContent = pct(r.prevalence);
    $("sheetEvidence").textContent = evidenceText(r);
    $("sheetFarm").textContent = farmText(r);
    $("sheetVerdict").textContent = verdictText(r, reward, elig);
    var ol = $("sheetSteps");
    ol.innerHTML = "";
    r.farm_steps.forEach(function (s) {
      var li = document.createElement("li");
      li.textContent = s;
      ol.appendChild(li);
    });
  }

  function openSheet(r) {
    current = r;
    $("inReward").value = "100";
    $("inElig").value = "25";
    renderSheet();
    $("sheetWrap").hidden = false;
    document.body.style.overflow = "hidden";
  }

  function closeSheet() {
    current = null;
    $("sheetWrap").hidden = true;
    document.body.style.overflow = "";
  }

  function renderAudit() {
    var v = validation;
    var cands = v.candidates || [];
    $("auditIntro").textContent =
      "Positive recorded market cap is the target. A token-identity hash reserves two selection folds (" +
      (v.foldSizes ? v.foldSizes[0] : "?") + " and " + (v.foldSizes ? v.foldSizes[1] : "?") +
      ") and an untouched audit fold (" + (v.foldSizes ? v.foldSizes[4] : "?") +
      "). Lower median multiplicative error wins. A candidate must beat the global baseline on both selection folds.";
    var body = $("auditRows");
    body.innerHTML = "";
    cands.forEach(function (c) {
      var tr = document.createElement("tr");
      if (c.name === v.selected) tr.className = "sel";
      var name = document.createElement("td");
      name.textContent = c.name + (c.name === v.selected ? " · selected" : "");
      var fa = document.createElement("td");
      fa.textContent = c.foldA.toFixed(2) + "×";
      var fb = document.createElement("td");
      fb.textContent = c.foldB.toFixed(2) + "×";
      tr.appendChild(name);
      tr.appendChild(fa);
      tr.appendChild(fb);
      body.appendChild(tr);
    });
    $("auditVerdict").textContent =
      "Independent check · " + (v.audit ? v.audit.toFixed(2) : "—") + "× vs " +
      (v.auditBaseline ? v.auditBaseline.toFixed(2) : "—") + "× baseline";
  }

  function init() {
    renderKpis();
    renderLanes();
    fillFilters();
    renderTable();
    renderAudit();
    $("q").addEventListener("input", function (e) {
      state.q = e.target.value;
      renderTable();
    });
    $("fCat").addEventListener("change", function (e) {
      state.cat = e.target.value;
      renderTable();
    });
    $("fChain").addEventListener("change", function (e) {
      state.chain = e.target.value;
      renderTable();
    });
    $("fTvl").addEventListener("change", function (e) {
      state.tvl = e.target.value;
      renderTable();
    });
    $("fSort").addEventListener("change", function (e) {
      state.sort = e.target.value;
      renderTable();
    });
    $("auditBtn").addEventListener("click", function () {
      var panel = $("auditPanel");
      var open = panel.hidden;
      panel.hidden = !open;
      $("auditBtn").textContent = open ? "Close audit ×" : "Model audit >";
      if (open) panel.scrollIntoView({ block: "nearest" });
    });
    $("sheetClose").addEventListener("click", closeSheet);
    $("sheetWrap").addEventListener("click", function (e) {
      if (e.target === $("sheetWrap")) closeSheet();
    });
    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape") closeSheet();
    });
    $("inReward").addEventListener("input", renderSheet);
    $("inElig").addEventListener("input", renderSheet);
  }

  init();
})();
