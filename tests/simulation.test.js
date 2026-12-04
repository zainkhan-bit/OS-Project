/*
 * Tests for the simulation engine. Run with:  node tests/simulation.test.js
 * (No dependencies; uses Node's built-in test runner and assert.)
 */
'use strict';

var test = require('node:test');
var assert = require('node:assert');
var DS = require('../js/simulation.js');

function run(strategy, seed, ticks) {
  var sim = new DS.Simulation({ strategy: strategy, seed: seed });
  for (var t = 0; t < ticks && !sim.deadlocked; t++) {
    sim.step();
    checkInvariants(sim);
  }
  return sim;
}

/** Safety properties that must hold after every tick, for every strategy. */
function checkInvariants(sim) {
  var n = sim.options.n;
  // Every fork has at most one holder and the holder lists agree with it.
  var count = new Array(n).fill(0);
  sim.philosophers.forEach(function (p) {
    p.held.forEach(function (f) {
      count[f]++;
      assert.strictEqual(sim.forks[f], p.id, 'fork ' + f + ' owner mismatch');
      assert.ok(f === sim.leftFork(p.id) || f === sim.rightFork(p.id), 'P' + p.id + ' holds a non-adjacent fork');
    });
    if (p.state === 'eating') assert.strictEqual(p.held.length, 2, 'eating without two forks');
    if (p.state === 'thinking') assert.strictEqual(p.held.length, 0, 'thinking while holding a fork');
  });
  count.forEach(function (c) { assert.ok(c <= 1, 'fork held twice'); });
  // Two neighbours never eat at the same time.
  for (var i = 0; i < n; i++) {
    var a = sim.philosophers[i];
    var b = sim.philosophers[(i + 1) % n];
    assert.ok(!(a.state === 'eating' && b.state === 'eating'), 'neighbours eating together');
  }
  // Waiter never lets all n philosophers compete.
  if (sim.options.strategy === 'waiter') {
    var permits = sim.philosophers.filter(function (p) { return p.hasPermit; }).length;
    assert.ok(permits <= n - 1);
    assert.strictEqual(permits + sim.waiterPermits, n - 1);
  }
  // Mutex strategy never holds exactly one fork (no hold and wait).
  if (sim.options.strategy === 'atomic') {
    sim.philosophers.forEach(function (p) { assert.notStrictEqual(p.held.length, 1); });
  }
}

test('naive strategy deadlocks in most runs', function () {
  var deadlocks = 0;
  for (var seed = 1; seed <= 50; seed++) {
    var sim = run('naive', seed, 1000);
    if (sim.deadlocked) {
      deadlocks++;
      // The detected cycle covers all five philosophers, each holding its left fork.
      assert.strictEqual(sim.deadlockCycle.length, 5);
      sim.philosophers.forEach(function (p) {
        assert.strictEqual(p.state, 'hungry');
        assert.deepStrictEqual(p.held, [sim.leftFork(p.id)]);
      });
    }
  }
  assert.ok(deadlocks >= 25, 'expected frequent deadlocks, got ' + deadlocks + '/50');
});

['ordering', 'waiter', 'atomic'].forEach(function (strategy) {
  test(strategy + ' strategy never deadlocks and keeps everyone fed', function () {
    for (var seed = 1; seed <= 50; seed++) {
      var sim = run(strategy, seed, 2000);
      assert.strictEqual(sim.deadlocked, false, strategy + ' deadlocked with seed ' + seed);
      assert.strictEqual(sim.deadlockCount, 0);
      sim.philosophers.forEach(function (p) {
        assert.ok(p.meals > 0, 'P' + (p.id + 1) + ' never ate with seed ' + seed);
      });
    }
  });
});

test('longer hesitation between forks makes deadlock more likely', function () {
  function rate(delay) {
    var hits = 0;
    for (var seed = 1; seed <= 40; seed++) {
      var sim = new DS.Simulation({ strategy: 'naive', seed: seed, pickupDelay: delay });
      for (var t = 0; t < 1000 && !sim.deadlocked; t++) sim.step();
      if (sim.deadlocked) hits++;
    }
    return hits;
  }
  assert.ok(rate(8) > rate(1), 'delay 8: ' + rate(8) + ', delay 1: ' + rate(1));
});

test('recover breaks the deadlock and the simulation continues', function () {
  var seed = 1;
  var sim;
  do {
    sim = run('naive', seed++, 1000);
  } while (!sim.deadlocked);
  var meals = sim.stats().totalMeals;
  sim.recover();
  assert.strictEqual(sim.deadlocked, false);
  sim.forks.forEach(function (f) { assert.strictEqual(f, -1); });
  for (var t = 0; t < 500; t++) {
    sim.step();
    if (sim.deadlocked) sim.recover();
  }
  assert.ok(sim.stats().totalMeals > meals);
});

test('wait-for graph detects a hand-built circular wait', function () {
  var sim = new DS.Simulation({ strategy: 'naive', seed: 1 });
  sim.philosophers.forEach(function (p) {
    p.state = 'hungry';
    p.hungrySince = 0;
    p.held = [sim.leftFork(p.id)];
    sim.forks[sim.leftFork(p.id)] = p.id;
    p.waitingFor = { type: 'fork', fork: sim.rightFork(p.id) };
  });
  var cycle = sim.detectDeadlock();
  assert.ok(cycle);
  assert.strictEqual(cycle.length, 5);
  assert.strictEqual(sim.deadlocked, true);
});

test('seeded runs are reproducible', function () {
  var a = run('ordering', 42, 500).stats();
  var b = run('ordering', 42, 500).stats();
  assert.deepStrictEqual(a, b);
});

test('compareStrategies reports deadlocks only for naive', function () {
  var rows = DS.compareStrategies(10, 400);
  assert.strictEqual(rows.length, 4);
  rows.forEach(function (r) {
    if (r.strategy === 'naive') assert.ok(r.deadlockedRuns > 0);
    else assert.strictEqual(r.deadlockedRuns, 0);
  });
});
