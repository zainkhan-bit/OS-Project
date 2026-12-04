/*
 * Canvas renderer for the dining table.
 * Draws philosophers (coloured by state), forks (on the table or in a
 * philosopher's hand) and, during a deadlock, the wait-for cycle as arrows.
 */
(function (root) {
  'use strict';

  var COLORS = {
    thinking: '#4a7bea',
    hungry: '#f2c037',
    eating: '#2fb36a',
    deadlocked: '#e0453a',
    table: '#c79a63',
    tableEdge: '#9c7445',
    fork: '#5b6170',
    forkHeld: '#2b2f38',
    text: '#1f2430',
    starving: '#8a2be2',
  };

  function Renderer(canvas, sim) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.sim = sim;
    this.forkPos = []; // animated positions { angle, radius }
    this.setupHiDPI();
  }

  Renderer.prototype.setupHiDPI = function () {
    var ratio = root.devicePixelRatio || 1;
    this.size = 560;
    this.canvas.width = this.size * ratio;
    this.canvas.height = this.size * ratio;
    this.ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  };

  Renderer.prototype.setSimulation = function (sim) {
    this.sim = sim;
    this.forkPos = [];
  };

  Renderer.prototype.seatAngle = function (i) {
    var n = this.sim.options.n;
    return -Math.PI / 2 + (i * 2 * Math.PI) / n;
  };

  /** Where fork f should be drawn: on the table, or next to its holder. */
  Renderer.prototype.forkTarget = function (f) {
    var n = this.sim.options.n;
    var step = (2 * Math.PI) / n;
    var holder = this.sim.forks[f];
    // Fork f lies between philosopher f-1 and philosopher f.
    var restAngle = this.seatAngle(f) - step / 2;
    if (holder === -1) return { angle: restAngle, radius: 112 };
    var seat = this.seatAngle(holder);
    // Left fork (f === holder) on one side, right fork on the other.
    var side = f === holder ? -1 : 1;
    return { angle: seat + side * step * 0.2, radius: 165 };
  };

  function lerpAngle(a, b, t) {
    var d = b - a;
    while (d > Math.PI) d -= 2 * Math.PI;
    while (d < -Math.PI) d += 2 * Math.PI;
    return a + d * t;
  }

  Renderer.prototype.draw = function () {
    var ctx = this.ctx;
    var sim = this.sim;
    var c = this.size / 2;
    var n = sim.options.n;

    ctx.clearRect(0, 0, this.size, this.size);

    // Table
    ctx.beginPath();
    ctx.arc(c, c, 150, 0, Math.PI * 2);
    ctx.fillStyle = COLORS.table;
    ctx.fill();
    ctx.lineWidth = 6;
    ctx.strokeStyle = COLORS.tableEdge;
    ctx.stroke();

    // Plates
    for (var i = 0; i < n; i++) {
      var a = this.seatAngle(i);
      var px = c + Math.cos(a) * 120;
      var py = c + Math.sin(a) * 120;
      ctx.beginPath();
      ctx.arc(px, py, 18, 0, Math.PI * 2);
      ctx.fillStyle = '#fff';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#e3d6c2';
      ctx.stroke();
      if (sim.philosophers[i].state === 'eating') {
        ctx.beginPath();
        ctx.arc(px, py, 10, 0, Math.PI * 2);
        ctx.fillStyle = '#e8a33d';
        ctx.fill();
      }
    }

    // Centre text
    ctx.fillStyle = '#fff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '600 15px system-ui, sans-serif';
    if (sim.deadlocked) {
      ctx.fillText('DEADLOCK', c, c - 8);
      ctx.font = '13px system-ui, sans-serif';
      ctx.fillText('circular wait', c, c + 12);
    } else if (sim.options.strategy === 'waiter') {
      ctx.fillText('Waiter', c, c - 8);
      ctx.font = '13px system-ui, sans-serif';
      ctx.fillText(sim.waiterPermits + ' of ' + (n - 1) + ' seats free', c, c + 12);
    } else if (sim.options.strategy === 'atomic') {
      ctx.fillText('Mutex', c, c - 8);
      ctx.font = '13px system-ui, sans-serif';
      ctx.fillText('both forks or none', c, c + 12);
    }

    // Forks (animated towards their target)
    for (var f = 0; f < n; f++) {
      var target = this.forkTarget(f);
      var pos = this.forkPos[f] || { angle: target.angle, radius: target.radius };
      pos.angle = lerpAngle(pos.angle, target.angle, 0.25);
      pos.radius += (target.radius - pos.radius) * 0.25;
      this.forkPos[f] = pos;
      this.drawFork(c + Math.cos(pos.angle) * pos.radius, c + Math.sin(pos.angle) * pos.radius, pos.angle, f, sim.forks[f] !== -1);
    }

    // Wait-for arrows during a deadlock
    if (sim.deadlocked) this.drawCycle(c);

    // Philosophers
    for (var k = 0; k < n; k++) this.drawPhilosopher(c, k);
  };

  Renderer.prototype.drawFork = function (x, y, angle, f, held) {
    var ctx = this.ctx;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle + Math.PI / 2);
    ctx.fillStyle = held ? COLORS.forkHeld : COLORS.fork;
    // handle
    ctx.fillRect(-2.5, -4, 5, 26);
    // head and tines
    ctx.fillRect(-8, -12, 16, 6);
    for (var t = -8; t <= 6; t += 4.66) ctx.fillRect(t, -24, 2.5, 13);
    ctx.restore();

    ctx.fillStyle = COLORS.text;
    ctx.font = '600 12px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    var lx = x + Math.cos(angle) * -20;
    var ly = y + Math.sin(angle) * -20;
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.beginPath();
    ctx.arc(lx, ly, 9, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = COLORS.text;
    ctx.fillText(String(f + 1), lx, ly + 0.5);
  };

  Renderer.prototype.philosopherColor = function (p) {
    if (this.sim.deadlocked && this.sim.deadlockCycle.indexOf(p.id) !== -1) return COLORS.deadlocked;
    return COLORS[p.state];
  };

  Renderer.prototype.drawPhilosopher = function (c, i) {
    var ctx = this.ctx;
    var sim = this.sim;
    var p = sim.philosophers[i];
    var a = this.seatAngle(i);
    var x = c + Math.cos(a) * 218;
    var y = c + Math.sin(a) * 218;
    var r = 34;

    if (sim.isStarving(p)) {
      ctx.save();
      ctx.setLineDash([6, 4]);
      ctx.lineWidth = 3;
      ctx.strokeStyle = COLORS.starving;
      ctx.beginPath();
      ctx.arc(x, y, r + 7, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fillStyle = this.philosopherColor(p);
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(0,0,0,0.15)';
    ctx.stroke();

    ctx.fillStyle = p.state === 'hungry' && !sim.deadlocked ? '#3a2c00' : '#fff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '700 17px system-ui, sans-serif';
    ctx.fillText('P' + (i + 1), x, y - 6);
    ctx.font = '12px system-ui, sans-serif';
    ctx.fillText(p.meals + (p.meals === 1 ? ' meal' : ' meals'), x, y + 11);
  };

  Renderer.prototype.drawCycle = function (c) {
    var ctx = this.ctx;
    var sim = this.sim;
    var cycle = sim.deadlockCycle;
    ctx.save();
    ctx.strokeStyle = COLORS.deadlocked;
    ctx.fillStyle = COLORS.deadlocked;
    ctx.lineWidth = 3;
    for (var k = 0; k < cycle.length; k++) {
      var from = cycle[k];
      var to = cycle[(k + 1) % cycle.length];
      var a1 = this.seatAngle(from);
      var a2 = this.seatAngle(to);
      var px1 = c + Math.cos(a1) * 218, py1 = c + Math.sin(a1) * 218;
      var px2 = c + Math.cos(a2) * 218, py2 = c + Math.sin(a2) * 218;
      var d = Math.hypot(px2 - px1, py2 - py1);
      var ux = (px2 - px1) / d, uy = (py2 - py1) / d;
      // start and end just outside the two philosopher circles
      var x1 = px1 + ux * 40, y1 = py1 + uy * 40;
      var x2 = px2 - ux * 40, y2 = py2 - uy * 40;
      var mid = lerpAngle(a1, a2, 0.5);
      var cx = c + Math.cos(mid) * 185, cy = c + Math.sin(mid) * 185;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.quadraticCurveTo(cx, cy, x2, y2);
      ctx.stroke();
      var ang = Math.atan2(y2 - cy, x2 - cx);
      ctx.beginPath();
      ctx.moveTo(x2, y2);
      ctx.lineTo(x2 - 12 * Math.cos(ang - 0.4), y2 - 12 * Math.sin(ang - 0.4));
      ctx.lineTo(x2 - 12 * Math.cos(ang + 0.4), y2 - 12 * Math.sin(ang + 0.4));
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  };

  root.TableRenderer = Renderer;
})(this);
