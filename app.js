"use strict";
(function () {
  var lastResult = null;
  var $ = function (id) { return document.getElementById(id); };

  var PRESETS = {
    idle:  { title: "Idle Tank Factory", genre: "idle", session: 8, controls: "mouse-touch", monetization: "ads", size: 6, cadence: "weekly", languages: "en, zh", exclusivity: false },
    snake: { title: "Neon Snake Arena", genre: "snake-io", session: 4, controls: "mouse", monetization: "ads", size: 4, cadence: "monthly", languages: "en", exclusivity: true },
    merge: { title: "Merge Jewels", genre: "merge", session: 5, controls: "mouse-touch", monetization: "ads", size: 9, cadence: "one-shot", languages: "en", exclusivity: false }
  };

  function applyPreset(name) {
    var p = PRESETS[name]; if (!p) return;
    $("title").value = p.title; $("genre").value = p.genre; $("session").value = p.session;
    $("controls").value = p.controls; $("monetization").value = p.monetization;
    $("size").value = p.size; $("cadence").value = p.cadence;
    $("languages").value = p.languages; $("exclusivity").checked = p.exclusivity;
  }

  function readProfile() {
    return {
      title: $("title").value.trim() || "Untitled game",
      genre: $("genre").value,
      session_minutes: Math.max(0.5, Number($("session").value) || 5),
      controls: $("controls").value,
      monetization: $("monetization").value,
      exclusivity_ok: $("exclusivity").checked,
      build_size_mb: Math.max(0.1, Number($("size").value) || 5),
      languages: $("languages").value.split(",").map(function (s) { return s.trim(); }).filter(Boolean),
      update_cadence: $("cadence").value
    };
  }

  function addMsg(text, who) {
    var div = document.createElement("div");
    div.className = "msg " + who;
    div.textContent = text;
    $("chat").appendChild(div);
    $("chat").scrollTop = $("chat").scrollHeight;
    return div;
  }

  function renderScores(ranked) {
    var box = $("scores"); box.innerHTML = "";
    ranked.forEach(function (r) {
      var row = document.createElement("div"); row.className = "bar";
      var name = document.createElement("span"); name.textContent = r.name;
      var track = document.createElement("div"); track.className = "track";
      var fill = document.createElement("div"); fill.className = "fill"; fill.style.width = "0%";
      track.appendChild(fill);
      var val = document.createElement("span"); val.textContent = r.score + "/100";
      row.appendChild(name); row.appendChild(track); row.appendChild(val);
      box.appendChild(row);
      requestAnimationFrame(function () { fill.style.width = r.score + "%"; });
    });
  }

  function convene() {
    var profile = readProfile();
    var result = window.AgenticRuntime.evaluate(profile);
    lastResult = result;
    // Site action: the agent network updates the page scoreboard + verdict.
    renderScores(result.ranked);
    var verdict = $("verdict");
    verdict.hidden = false;
    verdict.textContent = "Council verdict — " + result.verdict;
    // Reveal each agent's findings in sequence.
    result.agents.forEach(function (agent, i) {
      setTimeout(function () {
        var card = document.querySelector('[data-agent="' + agent.name + '"]');
        if (!card) return;
        card.classList.add("active");
        card.innerHTML = "";
        var h = document.createElement("h3"); h.textContent = agent.title; card.appendChild(h);
        agent.lines.forEach(function (line) {
          var p = document.createElement("p"); p.textContent = line; card.appendChild(p);
        });
      }, 250 * i);
    });
    addMsg("Council convened for “" + profile.title + "”. " + result.verdict, "council");
  }

  function ask() {
    var q = $("question").value.trim();
    if (!q) return;
    addMsg(q, "me");
    $("question").value = "";
    addMsg(window.AgenticRuntime.answerFollowUp(q, lastResult), "council");
  }

  function enhance() {
    if (!lastResult) { addMsg("Convene the council first, then I can summarize its result with your LLM.", "council"); return; }
    var btn = $("enhance"); btn.disabled = true; btn.textContent = "Calling your provider…";
    window.AgenticRuntime.enhanceWithLLM(
      { endpoint: $("endpoint").value.trim(), model: $("model").value.trim(), key: $("apikey").value.trim() },
      lastResult
    ).then(function (text) {
      addMsg("Your LLM's summary: " + text, "council");
    }).catch(function (err) {
      addMsg("LLM summary failed: " + err.message + " The offline council result above still stands.", "council");
    }).then(function () {
      btn.disabled = false; btn.textContent = "Write summary with my LLM";
    });
  }

  document.querySelectorAll("[data-preset]").forEach(function (btn) {
    btn.addEventListener("click", function () { applyPreset(btn.getAttribute("data-preset")); convene(); });
  });
  $("convene").addEventListener("click", convene);
  $("ask").addEventListener("click", ask);
  $("question").addEventListener("keydown", function (e) { if (e.key === "Enter") ask(); });
  $("enhance").addEventListener("click", enhance);

  // Expose site actions for other agents / runtimes (see agent-manifest.json).
  window.IndieGameLaunchCouncil = {
    website_evaluate_game: function (profile) {
      lastResult = window.AgenticRuntime.evaluate(profile);
      renderScores(lastResult.ranked);
      return lastResult;
    },
    website_get_last_recommendation: function () { return lastResult; }
  };
})();
