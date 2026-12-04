/*
 * Dining Philosophers simulation engine.
 *
 * Pure logic with no DOM access, so it can run in the browser and in Node
 * (for the tests in tests/simulation.test.js).
 *
 * Model
 * -----
 * - Each philosopher is a "process" with a state machine:
 *     THINKING -> HUNGRY -> EATING -> THINKING ...
 * - Each fork is a shared resource that can be held by at most one
 *   philosopher (mutual exclusion). A fork is never taken away from its
 *   holder (no preemption).
 * - Time advances in discrete ticks. In every tick all philosophers get one
 *   turn, in a random order, which imitates a scheduler interleaving
 *   concurrent processes.
 * - Philosopher i sits between fork i (left) and fork (i + 1) % n (right).
 *
 * Strategies decide how a hungry philosopher acquires its forks:
 *   naive    - left fork first, then right fork          (can deadlock)
 *   ordering - lower-numbered fork first                 (breaks circular wait)
 *   waiter   - ask a waiter (semaphore = n - 1) first    (breaks circular wait)
 *   atomic   - take both forks at once under a mutex     (breaks hold and wait)
 */
(function (root) {
  'use strict';

  var STATE = {
    THINKING: 'thinking',
    HUNGRY: 'hungry',
    EATING: 'eating',
  };

  var STRATEGIES = {
    naive: {
      name: 'Naive (left fork first)',
      short: 'Naive',
      description:
        'Every philosopher picks up the left fork, then waits for the right fork. ' +
        'If all of them grab their left fork together, each waits forever for a ' +
        'neighbour: a circular wait, so a deadlock.',
      // Which of the four Coffman conditions still hold under this strategy.
      conditions: { mutualExclusion: true, holdAndWait: true, noPreemption: true, circularWait: true },
      broken: 'None. All four conditions hold, so deadlock is possible.',
    },
    ordering: {
      name: 'Fix 1: Resource ordering',
      short: 'Ordering',
      description:
        'Forks are numbered and every philosopher always picks up the lower-numbered ' +
        'fork first. The last philosopher therefore reaches for the same fork as the ' +
        'first one, so a cycle of waiting can never close.',
      conditions: { mutualExclusion: true, holdAndWait: true, noPreemption: true, circularWait: false },
      broken: 'Circular wait is broken by a global ordering of resources.',
    },
    waiter: {
      name: 'Fix 2: Waiter (max n-1 at the table)',
      short: 'Waiter',
      description:
        'A waiter (a counting semaphore initialised to n - 1) lets at most four ' +
        'philosophers try to eat at the same time. With five forks and only four ' +
        'competitors, at least one of them can always get both forks.',
      conditions: { mutualExclusion: true, holdAndWait: true, noPreemption: true, circularWait: false },
      broken: 'Circular wait is broken: n - 1 processes cannot form a cycle over n resources.',
    },
    atomic: {
      name: 'Fix 3: Semaphores / mutex (both forks atomically)',
      short: 'Mutex',
      description:
        'A mutex protects the table. A hungry philosopher checks both forks inside the ' +
        'critical section and takes them together only if both are free; otherwise it ' +
        'takes nothing and waits. Nobody ever holds one fork while waiting for another.',
      conditions: { mutualExclusion: true, holdAndWait: false, noPreemption: true, circularWait: true },
      broken: 'Hold and wait is broken: forks are taken all at once or not at all.',
    },
  };

  /** Small seeded PRNG (mulberry32) so runs can be reproduced in tests. */
  function makeRandom(seed) {
    var a = (seed >>> 0) || 1;
    return function () {
      a = (a + 0x6d2b79f5) >>> 0;
      var t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  var DEFAULTS = {
    n: 5,
    strategy: 'naive',
    seed: null, // null -> Math.random
    thinkMin: 2,
    thinkMax: 10,
    eatMin: 3,
    eatMax: 8,
    pickupDelay: 4, // max ticks between picking up the first and the second fork
    startSpread: 3, // philosophers get hungry within this many ticks of the start
    starvationThreshold: 60, // ticks of continuous hunger counted as starving
    maxLog: 300,
  };

  function Simulation(options) {
    this.options = Object.assign({}, DEFAULTS, options || {});
    this.listeners = [];
    this.reset();
  }

  Simulation.prototype.reset = function () {
    var o = this.options;
    if (!STRATEGIES[o.strategy]) throw new Error('Unknown strategy: ' + o.strategy);
    this.random = o.seed === null || o.seed === undefined ? Math.random : makeRandom(o.seed);
    this.tick = 0;
    this.forks = []; // forks[i] = id of holder, or -1 when the fork is on the table
    this.philosophers = [];
    this.waiterPermits = o.n - 1;
    this.deadlocked = false;
    this.deadlockCycle = [];
    this.deadlockCount = 0;
    this.log = [];
    for (var i = 0; i < o.n; i++) {
      this.forks.push(-1);
      this.philosophers.push({
        id: i,
        state: STATE.THINKING,
        timer: this.randInt(1, o.startSpread),
        held: [], // fork ids currently held
        cooldown: 0, // ticks left before reaching for the second fork
        hasPermit: false, // waiter strategy only
        waitingFor: null, // { type: 'fork', fork: id } or { type: 'waiter' }
        meals: 0,
        hungrySince: null,
        totalWait: 0,
        maxWait: 0,
      });
    }
    this.addLog('Simulation reset. Strategy: ' + STRATEGIES[o.strategy].name, 'info');
  };

  Simulation.prototype.setStrategy = function (strategy) {
    this.options.strategy = strategy;
    this.reset();
  };

  Simulation.prototype.randInt = function (min, max) {
    return min + Math.floor(this.random() * (max - min + 1));
  };

  Simulation.prototype.leftFork = function (id) {
    return id;
  };

  Simulation.prototype.rightFork = function (id) {
    return (id + 1) % this.options.n;
  };

  Simulation.prototype.addLog = function (text, kind) {
    var entry = { tick: this.tick, text: text, kind: kind || 'event' };
    this.log.push(entry);
    if (this.log.length > this.options.maxLog) this.log.shift();
    for (var i = 0; i < this.listeners.length; i++) this.listeners[i](entry);
  };

  Simulation.prototype.onLog = function (fn) {
    this.listeners.push(fn);
  };

  // Names shown to the user are 1-based (P1..P5, fork 1..5).
  function P(id) {
    return 'P' + (id + 1);
  }
  function F(id) {
    return 'fork ' + (id + 1);
  }

  /* ------------------------------------------------------------------ */
  /* Resource operations                                                 */
  /* ------------------------------------------------------------------ */

  /** Try to pick up one fork. Returns true on success. */
  Simulation.prototype.tryTake = function (p, fork) {
    if (this.forks[fork] === -1) {
      this.forks[fork] = p.id;
      p.held.push(fork);
      p.waitingFor = null;
      this.addLog(P(p.id) + ' picked up ' + F(fork), 'take');
      return true;
    }
    if (!p.waitingFor || p.waitingFor.fork !== fork) {
      this.addLog(P(p.id) + ' waits for ' + F(fork) + ' (held by ' + P(this.forks[fork]) + ')', 'wait');
    }
    p.waitingFor = { type: 'fork', fork: fork };
    return false;
  };

  Simulation.prototype.releaseAll = function (p) {
    for (var i = 0; i < p.held.length; i++) {
      this.forks[p.held[i]] = -1;
    }
    if (p.held.length) {
      this.addLog(
        P(p.id) + ' put down ' + p.held.map(function (f) { return 'fork ' + (f + 1); }).join(' and '),
        'release'
      );
    }
    p.held = [];
    if (p.hasPermit) {
      p.hasPermit = false;
      this.waiterPermits++;
    }
  };

  /**
   * Sequential acquisition used by naive, ordering and waiter: take `first`,
   * wait `pickupDelay` ticks, then take `second`. Returns true once both are held.
   */
  Simulation.prototype.acquireSequential = function (p, first, second) {
    if (p.held.length === 0) {
      if (this.tryTake(p, first)) p.cooldown = this.randInt(0, this.options.pickupDelay);
      return false;
    }
    if (p.cooldown > 0) {
      p.cooldown--;
      return false;
    }
    return this.tryTake(p, second);
  };

  /** Strategy-specific acquisition. Returns true when the philosopher holds both forks. */
  Simulation.prototype.acquire = function (p) {
    var left = this.leftFork(p.id);
    var right = this.rightFork(p.id);
    switch (this.options.strategy) {
      case 'naive':
        return this.acquireSequential(p, left, right);

      case 'ordering':
        return this.acquireSequential(p, Math.min(left, right), Math.max(left, right));

      case 'waiter':
        if (!p.hasPermit) {
          if (this.waiterPermits > 0) {
            this.waiterPermits--; // semaphore wait()
            p.hasPermit = true;
            p.waitingFor = null;
            this.addLog('Waiter lets ' + P(p.id) + ' reach for forks (' + this.waiterPermits + (this.waiterPermits === 1 ? ' seat' : ' seats') + ' left)', 'take');
          } else {
            if (!p.waitingFor || p.waitingFor.type !== 'waiter') {
              this.addLog(P(p.id) + ' waits for the waiter (table full)', 'wait');
            }
            p.waitingFor = { type: 'waiter' };
          }
          return false;
        }
        return this.acquireSequential(p, left, right);

      case 'atomic':
        // The check and the take happen in one tick turn with no interleaving:
        // this is the critical section protected by the table mutex.
        if (this.forks[left] === -1 && this.forks[right] === -1) {
          this.forks[left] = p.id;
          this.forks[right] = p.id;
          p.held = [left, right];
          p.waitingFor = null;
          this.addLog(P(p.id) + ' locked mutex and picked up ' + F(left) + ' and ' + F(right) + ' together', 'take');
          return true;
        }
        var busy = this.forks[left] !== -1 ? left : right;
        if (!p.waitingFor || p.waitingFor.fork !== busy) {
          this.addLog(P(p.id) + ' cannot get both forks, waits (holds nothing)', 'wait');
        }
        p.waitingFor = { type: 'fork', fork: busy };
        return false;
    }
    throw new Error('Unknown strategy: ' + this.options.strategy);
  };

  /* ------------------------------------------------------------------ */
  /* Main loop                                                           */
  /* ------------------------------------------------------------------ */

  Simulation.prototype.shuffledOrder = function () {
    var order = [];
    for (var i = 0; i < this.options.n; i++) order.push(i);
    for (var j = order.length - 1; j > 0; j--) {
      var k = Math.floor(this.random() * (j + 1));
      var t = order[j];
      order[j] = order[k];
      order[k] = t;
    }
    return order;
  };

  /** Advance one tick. Does nothing once a deadlock has been detected. */
  Simulation.prototype.step = function () {
    if (this.deadlocked) return;
    this.tick++;
    var o = this.options;
    var order = this.shuffledOrder();

    for (var i = 0; i < order.length; i++) {
      var p = this.philosophers[order[i]];
      switch (p.state) {
        case STATE.THINKING:
          if (--p.timer <= 0) {
            p.state = STATE.HUNGRY;
            p.hungrySince = this.tick;
            this.addLog(P(p.id) + ' is hungry', 'hungry');
          }
          break;

        case STATE.HUNGRY:
          if (this.acquire(p)) {
            var waited = this.tick - p.hungrySince;
            p.totalWait += waited;
            if (waited > p.maxWait) p.maxWait = waited;
            p.hungrySince = null;
            p.state = STATE.EATING;
            p.timer = this.randInt(o.eatMin, o.eatMax);
            this.addLog(P(p.id) + ' starts eating (waited ' + waited + ' ticks)', 'eat');
          }
          break;

        case STATE.EATING:
          if (--p.timer <= 0) {
            p.meals++;
            this.releaseAll(p);
            p.state = STATE.THINKING;
            p.timer = this.randInt(o.thinkMin, o.thinkMax);
            this.addLog(P(p.id) + ' finished meal #' + p.meals + ' and is thinking', 'think');
          }
          break;
      }
    }

    this.detectDeadlock();
  };

  /**
   * Deadlock detection with a wait-for graph.
   * Edge p -> q means p is waiting for a fork that q holds. Each philosopher
   * waits for at most one fork, so each node has at most one outgoing edge
   * and a cycle is found by simply following the edges.
   * A cycle where every member holds a fork and waits for another one can
   * never be resolved, because forks are never preempted.
   */
  Simulation.prototype.buildWaitFor = function () {
    var edges = {};
    for (var i = 0; i < this.philosophers.length; i++) {
      var p = this.philosophers[i];
      if (p.state === STATE.HUNGRY && p.waitingFor && p.waitingFor.type === 'fork') {
        var holder = this.forks[p.waitingFor.fork];
        if (holder !== -1 && holder !== p.id) edges[p.id] = holder;
      }
    }
    return edges;
  };

  Simulation.prototype.findCycle = function (edges) {
    for (var start = 0; start < this.philosophers.length; start++) {
      var seen = {};
      var path = [];
      var cur = start;
      while (cur !== undefined && !(cur in seen)) {
        seen[cur] = path.length;
        path.push(cur);
        cur = edges[cur];
      }
      if (cur !== undefined) {
        var cycle = path.slice(seen[cur]);
        // A real deadlock: nobody in the cycle can make progress.
        var stuck = true;
        for (var k = 0; k < cycle.length; k++) {
          var q = this.philosophers[cycle[k]];
          if (q.state !== STATE.HUNGRY || q.held.length === 0 || q.cooldown > 0) stuck = false;
        }
        if (stuck) return cycle;
      }
    }
    return null;
  };

  Simulation.prototype.detectDeadlock = function () {
    var cycle = this.findCycle(this.buildWaitFor());
    if (cycle) {
      this.deadlocked = true;
      this.deadlockCycle = cycle;
      this.deadlockCount++;
      this.addLog(
        'DEADLOCK detected at tick ' + this.tick + ': circular wait ' +
          cycle.map(P).concat(P(cycle[0])).join(' -> '),
        'deadlock'
      );
    }
    return cycle;
  };

  /**
   * Recover from a deadlock by preempting: everyone in the cycle drops their
   * forks and goes back to thinking. Used by the "Recover" button and the
   * comparison runner so a naive run can continue after a deadlock.
   */
  Simulation.prototype.recover = function () {
    if (!this.deadlocked) return;
    for (var i = 0; i < this.deadlockCycle.length; i++) {
      var p = this.philosophers[this.deadlockCycle[i]];
      this.releaseAll(p);
      if (p.hungrySince !== null) {
        var waited = this.tick - p.hungrySince;
        p.totalWait += waited;
        if (waited > p.maxWait) p.maxWait = waited;
      }
      p.hungrySince = null;
      p.waitingFor = null;
      p.cooldown = 0;
      p.state = STATE.THINKING;
      p.timer = this.randInt(this.options.thinkMin, this.options.thinkMax);
    }
    this.addLog('Recovered: deadlocked philosophers dropped their forks (forced preemption)', 'info');
    this.deadlocked = false;
    this.deadlockCycle = [];
  };

  /* ------------------------------------------------------------------ */
  /* Statistics                                                          */
  /* ------------------------------------------------------------------ */

  Simulation.prototype.currentWait = function (p) {
    return p.hungrySince === null ? 0 : this.tick - p.hungrySince;
  };

  Simulation.prototype.isStarving = function (p) {
    return this.currentWait(p) >= this.options.starvationThreshold;
  };

  Simulation.prototype.stats = function () {
    var self = this;
    var per = this.philosophers.map(function (p) {
      return {
        id: p.id,
        state: p.state,
        meals: p.meals,
        avgWait: p.meals ? p.totalWait / p.meals : 0,
        maxWait: Math.max(p.maxWait, self.currentWait(p)),
        currentWait: self.currentWait(p),
        starving: self.isStarving(p),
      };
    });
    var totalMeals = per.reduce(function (s, x) { return s + x.meals; }, 0);
    var totalWait = this.philosophers.reduce(function (s, p) { return s + p.totalWait; }, 0);
    var minMeals = Math.min.apply(null, per.map(function (x) { return x.meals; }));
    var maxMeals = Math.max.apply(null, per.map(function (x) { return x.meals; }));
    return {
      tick: this.tick,
      strategy: this.options.strategy,
      per: per,
      totalMeals: totalMeals,
      avgWait: totalMeals ? totalWait / totalMeals : 0,
      maxWait: Math.max.apply(null, per.map(function (x) { return x.maxWait; })),
      deadlockCount: this.deadlockCount,
      deadlocked: this.deadlocked,
      starving: per.filter(function (x) { return x.starving; }).map(function (x) { return x.id; }),
      fairness: maxMeals ? minMeals / maxMeals : 1,
    };
  };

  /**
   * Run every strategy headless `trials` times for up to `ticks` ticks each
   * (same seeds for every strategy, so the comparison is fair). A trial that
   * deadlocks stops at that point, just like the live simulator.
   */
  function compareStrategies(trials, ticks, overrides) {
    return Object.keys(STRATEGIES).map(function (key) {
      var row = {
        strategy: key,
        name: STRATEGIES[key].short,
        trials: trials,
        deadlockedRuns: 0,
        meals: 0,
        avgWait: 0,
        maxWait: 0,
        fairness: 0,
        starvedRuns: 0,
      };
      var waitSum = 0;
      var mealSum = 0;
      for (var trial = 1; trial <= trials; trial++) {
        var sim = new Simulation(Object.assign({}, overrides || {}, { strategy: key, seed: trial * 7919 }));
        var starved = false;
        for (var t = 0; t < ticks && !sim.deadlocked; t++) {
          sim.step();
          if (!starved && sim.philosophers.some(function (p) { return sim.isStarving(p); })) starved = true;
        }
        var s = sim.stats();
        if (s.deadlocked) row.deadlockedRuns++;
        if (starved) row.starvedRuns++;
        row.meals += s.totalMeals;
        mealSum += s.totalMeals;
        waitSum += s.avgWait * s.totalMeals;
        row.maxWait = Math.max(row.maxWait, s.maxWait);
        row.fairness += s.fairness;
      }
      row.meals = row.meals / trials;
      row.avgWait = mealSum ? waitSum / mealSum : 0;
      row.fairness = row.fairness / trials;
      return row;
    });
  }

  var api = {
    Simulation: Simulation,
    STATE: STATE,
    STRATEGIES: STRATEGIES,
    DEFAULTS: DEFAULTS,
    compareStrategies: compareStrategies,
    makeRandom: makeRandom,
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.DiningSim = api;
})(typeof self !== 'undefined' ? self : this);
