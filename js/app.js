/*
 * UI glue: wires the controls, the animation loop, the statistics panel and
 * the live log to the simulation engine.
 */
(function () {
  'use strict';

  var DS = window.DiningSim;
  var $ = function (id) { return document.getElementById(id); };

  var sim = new DS.Simulation({ strategy: $('strategy').value, pickupDelay: Number($('delay').value) });
  var renderer = new window.TableRenderer($('table'), sim);

  var running = false;
  var ticksPerSecond = Number($('speed').value);
  var lastFrame = 0;
  var accumulator = 0;

  var CONDITION_LABELS = {
    mutualExclusion: 'Mutual exclusion: a fork can be held by one philosopher only',
    holdAndWait: 'Hold and wait: holding one fork while waiting for the other',
    noPreemption: 'No preemption: a fork cannot be taken away from its holder',
    circularWait: 'Circular wait: P1 waits for P2, ..., P5 waits for P1',
  };

  /* ---------------- Log ---------------- */

  var logEl = $('log');
  function appendLog(entry) {
    var li = document.createElement('li');
    li.className = entry.kind;
    var t = document.createElement('span');
    t.className = 't';
    t.textContent = '[' + String(entry.tick).padStart(4, ' ') + ']';
    li.appendChild(t);
    li.appendChild(document.createTextNode(entry.text));
    logEl.insertBefore(li, logEl.firstChild);
    while (logEl.childNodes.length > 200) logEl.removeChild(logEl.lastChild);
  }
  function attachLog() {
    logEl.innerHTML = '';
    sim.log.forEach(appendLog);
    sim.onLog(appendLog);
  }

  /* ---------------- Strategy panel ---------------- */

  function renderStrategyInfo() {
    var info = DS.STRATEGIES[sim.options.strategy];
    $('strategy-title').textContent = info.name;
    $('strategy-desc').textContent = info.description;
    $('strategy-label').textContent = info.short;
    var ul = $('conditions');
    ul.innerHTML = '';
    Object.keys(CONDITION_LABELS).forEach(function (key) {
      var li = document.createElement('li');
      var holds = info.conditions[key];
      li.className = holds ? 'yes' : 'no';
      li.textContent = CONDITION_LABELS[key] + (holds ? '' : ' (broken)');
      ul.appendChild(li);
    });
    $('strategy-broken').textContent = info.broken;
  }

  /* ---------------- Statistics ---------------- */

  function fmt(x) {
    return Math.round(x * 10) / 10;
  }

  function renderStats() {
    var s = sim.stats();
    $('tick').textContent = s.tick;
    $('stat-meals').textContent = s.totalMeals;
    $('stat-wait').textContent = fmt(s.avgWait);
    $('stat-deadlocks').textContent = s.deadlockCount;
    $('stat-starving').textContent = s.starving.length ? s.starving.map(function (i) { return 'P' + (i + 1); }).join(', ') : 'None';

    var rows = s.per.map(function (p) {
      var inCycle = sim.deadlocked && sim.deadlockCycle.indexOf(p.id) !== -1;
      var state = inCycle ? 'deadlocked' : p.state;
      return (
        '<tr><td>P' + (p.id + 1) + '</td>' +
        '<td><span class="state-pill state-' + state + '">' + state + '</span></td>' +
        '<td>' + p.meals + '</td>' +
        '<td>' + fmt(p.avgWait) + '</td>' +
        '<td>' + p.maxWait + '</td>' +
        '<td>' + p.currentWait + (p.starving ? ' <span class="starving-tag">starving</span>' : '') + '</td></tr>'
      );
    });
    $('stats-body').innerHTML = rows.join('');

    var badge = $('status-badge');
    if (sim.deadlocked) {
      badge.textContent = 'Deadlocked';
      badge.className = 'badge badge-deadlock';
    } else if (running) {
      badge.textContent = 'Running';
      badge.className = 'badge badge-running';
    } else {
      badge.textContent = 'Paused';
      badge.className = 'badge badge-idle';
    }
    $('btn-recover').disabled = !sim.deadlocked;
    $('btn-start').disabled = running || sim.deadlocked;
    $('btn-step').disabled = running || sim.deadlocked;
    $('btn-pause').disabled = !running;
  }

  /* ---------------- Loop ---------------- */

  function frame(now) {
    if (!lastFrame) lastFrame = now;
    var dt = Math.min(now - lastFrame, 250);
    lastFrame = now;

    if (running) {
      accumulator += dt;
      var interval = 1000 / ticksPerSecond;
      var changed = false;
      while (accumulator >= interval) {
        accumulator -= interval;
        sim.step();
        changed = true;
        if (sim.deadlocked) {
          running = false;
          accumulator = 0;
          break;
        }
      }
      if (changed) renderStats();
    }
    renderer.draw();
    requestAnimationFrame(frame);
  }

  /* ---------------- Controls ---------------- */

  function newSimulation() {
    sim = new DS.Simulation({ strategy: $('strategy').value, pickupDelay: Number($('delay').value) });
    renderer.setSimulation(sim);
    attachLog();
    renderStrategyInfo();
    renderStats();
  }

  $('btn-start').addEventListener('click', function () {
    if (sim.deadlocked) return;
    running = true;
    renderStats();
  });
  $('btn-pause').addEventListener('click', function () {
    running = false;
    renderStats();
  });
  $('btn-step').addEventListener('click', function () {
    sim.step();
    renderStats();
  });
  $('btn-reset').addEventListener('click', function () {
    running = false;
    newSimulation();
  });
  $('btn-recover').addEventListener('click', function () {
    sim.recover();
    renderStats();
  });
  $('strategy').addEventListener('change', function () {
    running = false;
    newSimulation();
  });
  $('speed').addEventListener('input', function (e) {
    ticksPerSecond = Number(e.target.value);
    $('speed-out').textContent = ticksPerSecond;
  });
  $('delay').addEventListener('input', function (e) {
    sim.options.pickupDelay = Number(e.target.value);
    $('delay-out').textContent = e.target.value;
  });

  $('btn-compare').addEventListener('click', function () {
    var btn = $('btn-compare');
    btn.disabled = true;
    btn.textContent = 'Running...';
    // Let the button repaint before the (short) blocking computation.
    setTimeout(function () {
      var rows = DS.compareStrategies(30, 600, { pickupDelay: Number($('delay').value) });
      $('compare-body').innerHTML = rows
        .map(function (r) {
          return (
            '<tr><td>' + r.name + '</td>' +
            '<td>' + r.deadlockedRuns + ' / ' + r.trials + '</td>' +
            '<td>' + fmt(r.meals) + '</td>' +
            '<td>' + fmt(r.avgWait) + '</td>' +
            '<td>' + r.maxWait + '</td>' +
            '<td>' + Math.round(r.fairness * 100) + '%</td></tr>'
          );
        })
        .join('');
      $('compare-table').hidden = false;
      btn.disabled = false;
      btn.textContent = 'Run comparison again';
    }, 30);
  });

  attachLog();
  renderStrategyInfo();
  renderStats();
  requestAnimationFrame(frame);
})();
