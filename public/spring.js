'use strict';

// A spring for what a finger moves (the follow page's slide and its "Aa" sheet): it starts
// from where the thing is now, goes on at the speed it already has, and can be stopped at any
// moment to be grabbed again. No bounce by default (damping 1); `response` is how quickly it
// gets there, in seconds.
//
//   const run = SPRING.to({ from, to, velocity, onMove(value), onRest() }); // units, units/s
//   run.stop(); run.velocity()       // stopped where it is; its speed now
//   SPRING.project(velocity)         // how much further a thing let go at this speed would go
//   SPRING.rubber(over, size)        // past an edge: it gives less and less

(function () {
  const RATE = 0.995; // what is left of the speed after each ms

  function to({ from, to: target, velocity = 0, response = 0.35, rest = 0.5, onMove, onRest = null }) {
    const w = (2 * Math.PI) / response;
    const a = from - target;
    const b = velocity + w * a;
    let start = null;
    let time = 0;
    let frame = null;
    const offset = (s) => (a + b * s) * Math.exp(-w * s);
    const speed = (s) => (b - w * (a + b * s)) * Math.exp(-w * s);
    function tick(now) {
      if (start === null) start = now;
      time = Math.max(0, now - start) / 1000;
      if (Math.abs(offset(time)) < rest && Math.abs(speed(time)) < rest * 20) {
        frame = null;
        onMove(target);
        if (onRest) onRest();
        return;
      }
      frame = window.requestAnimationFrame(tick);
      onMove(target + offset(time));
    }
    frame = window.requestAnimationFrame(tick);
    return {
      stop() { window.cancelAnimationFrame(frame); frame = null; },
      velocity: () => (frame === null ? 0 : speed(time)),
    };
  }

  const project = (velocity) => ((velocity / 1000) * RATE) / (1 - RATE);
  const rubber = (over, size) => (over * size * 0.55) / (size + 0.55 * Math.abs(over));

  // The speed of a finger over its last 100 ms, in px/s. moves: [{ at (ms), v (px) }].
  const recent = (moves, now) => moves.filter((move) => now - move.at <= 100);
  function speedOf(moves, now) {
    const last = recent(moves, now);
    const a = last[0];
    const b = last[last.length - 1];
    return last.length > 1 && b.at > a.at ? ((b.v - a.v) / (b.at - a.at)) * 1000 : 0;
  }

  window.SPRING = { to, project, rubber, recent, speedOf };
})();
