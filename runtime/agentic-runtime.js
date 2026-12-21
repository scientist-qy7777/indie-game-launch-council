/*
 * Indie Game Launch Council — browser runtime.
 *
 * Runs the agent network described in indie_game_launch_council.network.json
 * entirely in the visitor's browser. Two modes:
 *   1. Offline rule engine (default): deterministic scoring, no key needed.
 *   2. BYOK LLM enhancement (optional): if the visitor configures their own
 *      OpenAI-compatible endpoint + model + key, the council result is sent
 *      to that endpoint only, for a written summary. The key is held in page
 *      memory by the UI layer and never stored or sent anywhere else.
 */
(function (global) {
  "use strict";

  var PLATFORMS = [
    {
      id: "poki", name: "Poki", base: 6,
      genreFit: { idle: 55, puzzle: 80, arcade: 85, "snake-io": 90, racing: 85, merge: 75, defense: 70, other: 60 },
      idealSession: [3, 12], controls: ["mouse", "touch", "mouse-touch", "keyboard-mouse"],
      monetization: ["ads"], exclusivity: "required-web", queue: "curated-review",
      note: "Curated catalogue and web exclusivity: strong revenue per play if accepted, but the title cannot be on other web portals while exclusive."
    },
    {
      id: "crazygames", name: "CrazyGames", base: 5,
      genreFit: { idle: 70, puzzle: 75, arcade: 85, "snake-io": 95, racing: 90, merge: 65, defense: 75, other: 65 },
      idealSession: [2, 10], controls: ["mouse", "keyboard", "mouse-touch", "keyboard-mouse"],
      monetization: ["ads", "iap"], exclusivity: "none", queue: "one-in-review",
      note: "Large audience, but effectively one game in review / Basic Launch at a time per developer, so queue order matters."
    },
    {
      id: "y8", name: "Y8", base: 0,
      genreFit: { idle: 65, puzzle: 70, arcade: 80, "snake-io": 85, racing: 85, merge: 60, defense: 70, other: 60 },
      idealSession: [2, 8], controls: ["mouse", "keyboard", "mouse-touch", "keyboard-mouse"],
      monetization: ["ads"], exclusivity: "none", queue: "limited-slots",
      note: "Broad catalogue with limited concurrent review slots; overused concepts without a twist get rejected and cannot be resubmitted."
    },
    {
      id: "playgama", name: "Playgama", base: -2,
      genreFit: { idle: 60, puzzle: 70, arcade: 75, "snake-io": 80, racing: 75, merge: 70, defense: 65, other: 60 },
      idealSession: [2, 8], controls: ["mouse", "touch", "mouse-touch"],
      monetization: ["ads"], exclusivity: "none", queue: "qualification",
      note: "Distribution network: games sit in Qualification until they hit play-count, session-length and ad-show targets, so traffic seeding is the bottleneck."
    },
    {
      id: "itch", name: "itch.io", base: -3,
      genreFit: { idle: 85, puzzle: 70, arcade: 65, "snake-io": 55, racing: 60, merge: 60, defense: 65, other: 75 },
      idealSession: [3, 30], controls: ["mouse", "touch", "keyboard", "mouse-touch", "keyboard-mouse"],
      monetization: ["paid", "free", "iap"], exclusivity: "none", queue: "self-publish",
      note: "Self-publishing with no review queue: instant launch and tag-page discovery, but ad revenue is not built in and payout must be configured."
    }
  ];

  var SATURATED = { merge: "merge puzzles", "snake-io": "snake .io arenas", idle: "idle clickers" };

  function clamp(n, lo, hi) { return Math.max(lo, Math.min(hi, n)); }

  function scorePlatform(platform, p) {
    var reasons = [];
    var genreFit = platform.genreFit[p.genre] != null ? platform.genreFit[p.genre] : 60;
    var score = genreFit * 0.78 + (platform.base || 0);
    reasons.push("genre fit " + genreFit);

    var lo = platform.idealSession[0], hi = platform.idealSession[1];
    if (p.session_minutes >= lo && p.session_minutes <= hi) { score += 8; reasons.push("session length in the sweet spot"); }
    else if (p.session_minutes < lo) { score -= Math.min(14, (lo - p.session_minutes) * 4); reasons.push("sessions may feel too short here"); }
    else { score -= Math.min(12, (p.session_minutes - hi) * 1.2); reasons.push("sessions run long for this audience"); }

    if (platform.controls.indexOf(p.controls) >= 0) { score += 5; reasons.push("controls match the audience"); }
    else { score -= 12; reasons.push("control scheme is a mismatch"); }

    if (platform.monetization.indexOf(p.monetization) >= 0) { score += 6; reasons.push("monetization model supported"); }
    else { score -= 10; reasons.push("monetization model not native here"); }

    if (platform.exclusivity === "required-web") {
      if (p.exclusivity_ok) { score += 4; reasons.push("you accept web exclusivity"); }
      else { score -= 26; reasons.push("requires web exclusivity you declined"); }
    }
    if (p.build_size_mb > 50 && platform.id !== "itch") { score -= 8; reasons.push("large build hurts portal load times"); }
    if ((p.languages || []).length >= 2 && platform.id !== "itch") { score += 4; reasons.push("multi-language build helps portal reach"); }
    if (p.genre === "idle" && platform.id === "itch") { score += 8; reasons.push("idle/incremental tag pages drive discovery"); }
    if (p.update_cadence === "weekly" && platform.id === "itch") { score += 5; reasons.push("weekly updates compound on itch tag pages"); }
    if (p.update_cadence === "one-shot" && platform.queue === "qualification") { score -= 6; reasons.push("one-shot titles struggle to clear qualification targets"); }

    return { id: platform.id, name: platform.name, score: Math.round(clamp(score, 5, 97)), raw: score, reasons: reasons, note: platform.note, queue: platform.queue };
  }

  function scout(p) {
    var lines = [];
    lines.push("“" + p.title + "” reads as a " + p.genre + " title with ~" + p.session_minutes + "-minute sessions on " + p.controls + " controls.");
    if (SATURATED[p.genre]) {
      lines.push("Caution: " + SATURATED[p.genre] + " are saturated on portals. A clone with no new mechanic or style is a known rejection reason — name your twist in the first screenshot and the first 10 seconds.");
    } else {
      lines.push("The genre is not in the most saturated portal bucket, which helps review and click-through.");
    }
    if (p.session_minutes < 2) lines.push("Very short sessions cap ad impressions per play; add a meta loop (levels, collection, daily goal) before portal submission.");
    if (p.session_minutes > 15) lines.push("Long sessions suit itch.io and idle audiences more than quick-play portals.");
    return lines;
  }

  function rulesAnalyst(p, ranked) {
    return ranked.map(function (r) {
      var gate = {
        "curated-review": "gate: curated acceptance + web exclusivity",
        "one-in-review": "gate: one game in review / Basic Launch at a time — sequence your queue",
        "limited-slots": "gate: limited concurrent review slots; rejected concepts cannot be resubmitted",
        "qualification": "gate: must hit play / session / ad-show targets to leave Qualification",
        "self-publish": "gate: none — publish instantly, discovery is on you"
      }[r.queue];
      return r.name + " — " + gate + ".";
    }).concat(["Re-check each platform's live rules page before submitting; portal policies and holiday pauses change."]);
  }

  function riskAuditor(p, ranked) {
    var risks = [];
    if (SATURATED[p.genre]) risks.push({ risk: "Clone rejection (" + SATURATED[p.genre] + ")", action: "Write the one-line twist, show it in screenshot #1, and verify a stranger sees it within 10 seconds." });
    if (!p.exclusivity_ok) risks.push({ risk: "Exclusivity lock-in", action: "Keep Poki-class exclusivity for a title you can afford to keep off other portals; launch the rest non-exclusively first." });
    risks.push({ risk: "Review-queue delay", action: "Submit the strongest title first where only one game can be in review; keep the next build QA-ready so the slot never sits idle." });
    risks.push({ risk: "Qualification stall", action: "For distribution networks, plan a traffic seed (your own channels) before launch; targets are not met by listing alone." });
    risks.push({ risk: "Payout not configured", action: "Set up and verify the payout method/tax profile before revenue accrues; thresholds and holds apply." });
    if ((p.languages || []).length < 2) risks.push({ risk: "Single-language reach", action: "Add English UI text at minimum; portals are global and English metadata drives discovery." });
    return risks;
  }

  function evaluate(p) {
    var ranked = PLATFORMS.map(function (pl) { return scorePlatform(pl, p); })
      .sort(function (a, b) { return b.raw - a.raw; });
    var top = ranked[0], second = ranked[1];
    var verdict = "Launch “" + p.title + "” on " + top.name + " first (" + top.score + "/100), then " + second.name +
      " (" + second.score + "/100). Deciding factors for " + top.name + ": " + top.reasons.slice(0, 3).join("; ") + ".";
    if (top.id === "poki" && p.exclusivity_ok) verdict += " Note the trade: web exclusivity means holding this title back from other portals.";
    return {
      profile: p,
      ranked: ranked,
      verdict: verdict,
      agents: [
        { name: "portfolio_scout", title: "Portfolio Scout · 选品", lines: scout(p) },
        { name: "platform_rules_analyst", title: "Platform Rules Analyst · 规则", lines: rulesAnalyst(p, ranked) },
        { name: "market_fit_analyst", title: "Market Fit Analyst · 市场", lines: ranked.map(function (r) { return r.name + " " + r.score + "/100 — " + r.note; }) },
        { name: "risk_auditor", title: "Risk Auditor · 风险", lines: riskAuditor(p, ranked).map(function (r) { return r.risk + " → " + r.action; }) }
      ],
      checklist: riskAuditor(p, ranked).map(function (r) { return r.action; })
    };
  }

  function answerFollowUp(question, last) {
    var q = String(question || "").toLowerCase();
    if (!last) return "Run the council first (fill the game profile and press “Convene the council”), then ask me why, about risks, or about a specific platform.";
    var ranked = last.ranked;
    for (var i = 0; i < ranked.length; i++) {
      if (q.indexOf(ranked[i].name.toLowerCase()) >= 0 || q.indexOf(ranked[i].id) >= 0) {
        var r = ranked[i];
        return r.name + " scored " + r.score + "/100 (rank " + (i + 1) + "). " + r.note + " Factors: " + r.reasons.join("; ") + ".";
      }
    }
    if (/why|reason|为什么|为何/.test(q)) return last.verdict;
    if (/risk|reject|风险|拒/.test(q)) return "Top risks: " + last.agents[3].lines.join(" ");
    if (/china|中国|国内/.test(q)) return "For a China-based solo developer: keep payout method and tax profile ready before revenue accrues, expect some portals to be slow to load from the mainland when self-testing, and re-check each platform's current rules and holiday pauses before submitting. None of the five scored platforms requires a registered company for a basic listing, but verify on the live rules page.";
    if (/revenue|money|earn|赚钱|收入/.test(q)) return "I won't invent payout figures — portal revenue depends on plays, geography and ad fill. The controllable levers are: get accepted, keep sessions long enough for ad impressions, and don't let a review slot sit idle. Treat the scores as fit, not income forecasts.";
    if (/next|checklist|下一步|清单/.test(q)) return "Pre-submission checklist: " + last.checklist.map(function (c, i) { return (i + 1) + ". " + c; }).join(" ");
    return "Based on the last council run: " + last.verdict + " Ask me about a platform by name, or about risks / revenue / next steps.";
  }

  /* Optional BYOK enhancement. config: {endpoint, model, key}. */
  function enhanceWithLLM(config, result) {
    if (!config || !config.endpoint || !config.model || !config.key) {
      return Promise.reject(new Error("Configure endpoint, model and your own key first."));
    }
    var prompt = "You are the chair of an indie game launch council. In under 180 words, explain this recommendation to the developer, " +
      "name the main trade-off, and give the first three actions. Do not invent payout figures.\n\n" +
      JSON.stringify({ profile: result.profile, ranked: result.ranked.map(function (r) { return { platform: r.name, score: r.score, reasons: r.reasons }; }), verdict: result.verdict });
    return fetch(config.endpoint.replace(/\/$/, "") + "/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Authorization": "Bearer " + config.key },
      body: JSON.stringify({ model: config.model, messages: [{ role: "user", content: prompt }], temperature: 0.4 })
    }).then(function (res) {
      if (!res.ok) throw new Error("Provider returned HTTP " + res.status + " (check endpoint/model/key and browser CORS support).");
      return res.json();
    }).then(function (data) {
      var text = data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
      if (!text) throw new Error("Provider response had no message content.");
      return text;
    });
  }

  var api = { PLATFORMS: PLATFORMS, evaluate: evaluate, answerFollowUp: answerFollowUp, enhanceWithLLM: enhanceWithLLM, scorePlatform: scorePlatform };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.AgenticRuntime = api;
})(typeof window !== "undefined" ? window : globalThis);
