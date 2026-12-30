import { useEffect, useRef } from 'react';

const TURN = 2 * Math.PI;
const ROTATION_SECONDS = 100;
const RADIUS = 99;
const ORBITS = [
  { tilt: -.5, height: 61, period: 36 },
  { tilt: .73 + Math.PI, height: 50, period: -45 },
  { tilt: 1.52, height: 87, period: 57 },
];
type Point = [number, number, number];

function distance(a: Point, b: Point) {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

// Cutting each icosahedron edge at its thirds gives the corners of a football's 12 pentagons and 20 hexagons.
function footballSeams() {
  const phi = (1 + Math.sqrt(5)) / 2;
  const vertices: Point[] = [];
  for (const a of [-1, 1]) {
    for (const b of [-phi, phi]) vertices.push([0, a, b], [a, b, 0], [b, 0, a]);
  }
  const corners: Point[] = [];
  for (const a of vertices) {
    for (const b of vertices) {
      if (Math.abs(distance(a, b) - 2) < 1e-6) {
        corners.push([(2 * a[0] + b[0]) / 3, (2 * a[1] + b[1]) / 3, (2 * a[2] + b[2]) / 3]);
      }
    }
  }

  // Project short segments onto the sphere once so the seams curve around the rim.
  const seams: Point[][] = [];
  corners.forEach((a, i) => {
    for (const b of corners.slice(i + 1)) {
      if (Math.abs(distance(a, b) - 2 / 3) > 1e-6) continue;
      seams.push(Array.from({ length: 9 }, (_, step): Point => {
        const [x, y, z] = a.map((v, axis) => v + (b[axis] - v) * step / 8);
        const scale = RADIUS / Math.hypot(x, y, z);
        return [x * scale, y * scale, z * scale];
      }));
    }
  });
  return seams;
}

const seams = footballSeams();

function drawGlobe(ctx: CanvasRenderingContext2D, seconds: number) {
  const angle = .35 + TURN * seconds / ROTATION_SECONDS;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  ctx.clearRect(-140, -140, 280, 280);

  // Each flight path is tilted independently. The far arcs pass behind the ball.
  function orbits(front: boolean) {
    const start = front ? 0 : Math.PI;
    ORBITS.forEach(({ tilt, height, period }, index) => {
      ctx.save();
      ctx.rotate(tilt + .14 * Math.sin(angle + index));
      ctx.beginPath();
      ctx.ellipse(0, 0, 132, height, 0, start, start + Math.PI);
      ctx.strokeStyle = front ? '#91e4ff' : '#65bfff';
      ctx.lineWidth = front ? .85 : .65;
      ctx.stroke();
      for (let i = 0; i < 4; i++) {
        const phase = TURN * (seconds / period + i / 4) + index + .3;
        if ((Math.sin(phase) >= 0) !== front) continue;
        const x = 132 * Math.cos(phase);
        const y = height * Math.sin(phase);
        const beacon = i % 2 === 0;
        if (beacon) {
          const glow = ctx.createRadialGradient(x, y, 0, x, y, 8);
          glow.addColorStop(0, '#9efaff');
          glow.addColorStop(1, 'rgba(82,204,255,0)');
          ctx.fillStyle = glow;
          ctx.fillRect(x - 8, y - 8, 16, 16);
          ctx.beginPath();
          ctx.arc(x, y, 4.2, 0, TURN);
          ctx.stroke();
        }
        ctx.beginPath();
        ctx.arc(x, y, beacon ? 2 : 1.2, 0, TURN);
        ctx.fillStyle = '#e2faff';
        ctx.fill();
      }
      ctx.restore();
    });
  }

  orbits(false);
  const lighting = ctx.createRadialGradient(-24, -32, 0, 0, 0, RADIUS);
  lighting.addColorStop(0, '#2461a4');
  lighting.addColorStop(.86, '#0b2b62');
  lighting.addColorStop(1, '#2879b7');
  ctx.beginPath();
  ctx.arc(0, 0, RADIUS, 0, TURN);
  ctx.fillStyle = lighting;
  ctx.fill();
  ctx.strokeStyle = '#b0eaff';
  ctx.lineWidth = 1.25;
  ctx.stroke();

  ctx.beginPath();
  for (const seam of seams) {
    let visible = false;
    for (const [x, y, z] of seam) {
      const depth = z * cos - x * sin;
      if (visible) ctx.lineTo(x * cos + z * sin, y);
      else if (depth >= 0) ctx.moveTo(x * cos + z * sin, y);
      visible = depth >= 0;
    }
  }
  ctx.strokeStyle = '#86cafa';
  ctx.stroke();
  orbits(true);
}

export function FootballGraphic({ className, animated = true }: { className: string; animated?: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const element = canvas.current!;
    const ctx = element.getContext('2d');
    if (!ctx) return;
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const start = performance.now();
    let frame: number;
    const frameMs = 1000 / 30;
    let last = start;
    const draw = (now: number) => {
      if (now - last >= frameMs) {
        drawGlobe(ctx, (now - start) / 1000);
        last = now - (now - last) % frameMs;
      }
      frame = requestAnimationFrame(draw);
    };
    const refresh = () => {
      cancelAnimationFrame(frame);
      const size = element.clientWidth * 2;
      element.width = element.height = size;
      ctx.setTransform(size / 280, 0, 0, size / 280, size / 2, size / 2);
      ctx.rotate(-14 * Math.PI / 180);
      const moving = animated && !reducedMotion.matches;
      drawGlobe(ctx, moving ? (performance.now() - start) / 1000 : 0);
      if (moving) frame = requestAnimationFrame(draw);
    };
    const observer = new ResizeObserver(refresh);
    observer.observe(element);
    reducedMotion.addEventListener('change', refresh);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      reducedMotion.removeEventListener('change', refresh);
    };
  }, [animated]);

  return <canvas ref={canvas} className={className} width="280" height="280" aria-hidden="true" />;
}
