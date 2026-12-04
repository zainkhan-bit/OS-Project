# Dining Philosophers: Deadlock and Synchronization Simulator

Operating Systems course project (BSSE5-2, Riphah International University, Islamabad)
by **Zain Khan (66157)** and **Sameer Abdullah (64860)**.

An interactive, animated browser simulator of the classic Dining Philosophers
problem. Five philosophers share five forks. In **naive** mode every philosopher
takes the left fork first, so the table quickly ends up in a circular wait and
turns red (deadlock). Three fixes show how an operating system prevents it.

![Deadlock in naive mode](docs/deadlock.png)

## How to run

Nothing to install. It is plain HTML, CSS and JavaScript.

1. Download or clone the repository:
   ```bash
   git clone https://github.com/zainkhan-bit/OS-Project.git
   ```
2. Open `index.html` in any modern browser (Chrome, Edge, Firefox). Double-clicking the file is enough.

Optional, if you prefer a local web server:

```bash
npm start          # serves the folder on http://localhost:8080
# or
python3 -m http.server 8080
```

## How to use

| Control | What it does |
| --- | --- |
| **Start / Pause / Step** | Run the simulation, pause it, or advance one tick at a time. |
| **Reset** | Start a fresh table with the selected strategy. |
| **Recover (preempt)** | After a deadlock, force the stuck philosophers to drop their forks so the run continues. |
| **Strategy** | Naive, Fix 1 (resource ordering), Fix 2 (waiter), Fix 3 (semaphores / mutex). |
| **Speed** | Ticks per second (1 to 30). |
| **Hesitation between forks** | Max ticks a philosopher waits between picking up the first and the second fork. Higher means deadlock in naive mode becomes more likely. |
| **Run comparison** | Runs every strategy 30 times for 600 ticks each with the same random seeds and shows a table. |

Colours: **blue** thinking, **yellow** hungry, **green** eating, **red** deadlocked,
dashed purple ring = starving (hungry for 60 or more ticks).

Deadlock depends on timing, as in a real system. In naive mode it happens in roughly
3 out of 4 runs within the first few seconds. If the table keeps eating, press
**Reset** and **Start** again, or increase the hesitation.

## Strategies

| Strategy | How forks are taken | Deadlock condition broken |
| --- | --- | --- |
| Naive | Left fork, wait, then right fork | None, so deadlock can occur |
| Fix 1: Resource ordering | Lower-numbered fork first, then the higher one | Circular wait |
| Fix 2: Waiter | A counting semaphore (value 4) lets at most 4 philosophers reach for forks | Circular wait |
| Fix 3: Semaphores / mutex | Inside a mutex, take both forks only if both are free, otherwise take none | Hold and wait |

The panel on the right shows the four Coffman conditions (mutual exclusion, hold
and wait, no preemption, circular wait) and which one the selected strategy breaks.

## How it works

- **Philosophers as processes.** Each philosopher is a state machine:
  thinking, hungry, eating. Time advances in ticks, and in every tick the
  philosophers act in a random order, which imitates a scheduler interleaving
  concurrent processes.
- **Forks as shared resources.** A fork has at most one holder (mutual exclusion)
  and is never taken away (no preemption). Philosopher *i* uses fork *i* (left)
  and fork *i + 1* (right).
- **Deadlock detection.** After each tick the simulator builds a **wait-for
  graph**: an edge P*a* to P*b* means P*a* is waiting for a fork that P*b* holds.
  A cycle in which every member holds one fork and waits for another is a
  deadlock. The cycle is drawn as red arrows on the table.
- **Statistics.** Meals per philosopher, average and maximum waiting time,
  current wait, number of deadlocks, starvation indicator and a fairness score
  (fewest meals divided by most meals).

## Project structure

```
index.html              page layout and controls
css/style.css           styling
js/simulation.js        simulation engine (no DOM, also runs in Node)
js/render.js            canvas drawing of the table, forks and wait-for cycle
js/app.js               UI glue: controls, animation loop, stats, log
tests/simulation.test.js  automated tests for the engine
docs/                   screenshots
```

## Tests

Requires Node.js 18 or newer (no packages to install):

```bash
npm test
```

The tests check, after every tick, that no fork is held twice, that neighbours
never eat together and that an eating philosopher holds both forks. They also
check that naive mode deadlocks often, that the three fixes never deadlock and
feed every philosopher across 50 seeded runs, and that the wait-for graph finds
a hand-built circular wait.

## OS concepts covered

Deadlock, the four Coffman conditions, circular wait, resource allocation,
synchronization, mutex and semaphores, concurrency, starvation, deadlock
detection (wait-for graph), deadlock prevention and recovery by preemption.

## Acknowledgement

Built with help from Claude, an AI assistant by Anthropic.
