import { useEffect, useRef } from 'react';

interface StarDot {
  baseAngle: number;
  ring: number;
  speed: number;
  size: number;
  alpha: number;
  tint: 'white' | 'indigo' | 'cyan' | 'amber';
  depth: number;
}

interface DriftStar {
  x: number;
  y: number;
  z: number;
  size: number;
  tint: 'white' | 'cyan' | 'indigo';
}

// Whole-platform futuristic obsidian cosmic space field inspired directly by the reference video
export function AmbientSpaceField() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let width = window.innerWidth;
    let height = window.innerHeight;

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    window.addEventListener('resize', resize);

    // 720 luminous obsidian constellation dots arranged in a breathing 4-point star orbital matrix
    const dots: StarDot[] = Array.from({ length: 720 }, (_, i) => {
      const ring = Math.sqrt((i + 1) / 720);
      const tint: StarDot['tint'] =
        i % 7 === 0 ? 'indigo' : i % 11 === 0 ? 'cyan' : i % 29 === 0 ? 'amber' : 'white';
      return {
        baseAngle: i * 2.39996,
        ring,
        speed: 0.00042 + (1 - ring) * 0.00075,
        size: i % 9 === 0 ? 2.1 : i % 4 === 0 ? 1.45 : 1.05,
        alpha: 0.28 + (i % 6) * 0.105,
        tint,
        depth: 0.7 + (i % 5) * 0.14,
      };
    });

    // 130 subtle 3D warp-depth background stars drifting outward for a futuristic space-flight feel
    const warpStars: DriftStar[] = Array.from({ length: 130 }, (_, i) => ({
      x: (Math.sin(i * 12.9898) * 43758.5453) % 1,
      y: (Math.sin(i * 78.233) * 19341.1234) % 1,
      z: 0.15 + ((i * 0.037) % 0.85),
      size: 0.8 + (i % 3) * 0.45,
      tint: i % 5 === 0 ? 'cyan' : i % 3 === 0 ? 'indigo' : 'white',
    }));

    let rafId = 0;
    let t = 0;

    const draw = () => {
      if (!reducedMotion) t += 1;

      // Pitch-black obsidian void
      ctx.fillStyle = '#020308';
      ctx.fillRect(0, 0, width, height);

      // Vivid video-signature cosmic horizon aurora (indigo-blue left + warm solar-amber right + subtle bottom cyan nebula)
      const pulse = 0.88 + 0.12 * Math.sin(t * 0.012);

      const leftGlow = ctx.createRadialGradient(
        width * 0.1,
        -height * 0.04,
        24,
        width * 0.14,
        height * 0.08,
        width * 0.56
      );
      leftGlow.addColorStop(0, `rgba(79, 70, 229, ${0.24 * pulse})`);
      leftGlow.addColorStop(0.45, `rgba(56, 189, 248, ${0.09 * pulse})`);
      leftGlow.addColorStop(1, 'rgba(2, 3, 8, 0)');
      ctx.fillStyle = leftGlow;
      ctx.fillRect(0, 0, width, height);

      const rightGlow = ctx.createRadialGradient(
        width * 0.9,
        -height * 0.05,
        24,
        width * 0.86,
        height * 0.06,
        width * 0.52
      );
      rightGlow.addColorStop(0, `rgba(217, 119, 6, ${0.2 * pulse})`);
      rightGlow.addColorStop(0.45, `rgba(180, 83, 9, ${0.08 * pulse})`);
      rightGlow.addColorStop(1, 'rgba(2, 3, 8, 0)');
      ctx.fillStyle = rightGlow;
      ctx.fillRect(0, 0, width, height);

      const centerNebula = ctx.createRadialGradient(
        width * 0.5,
        height * 0.52,
        10,
        width * 0.5,
        height * 0.52,
        Math.max(width, height) * 0.44
      );
      centerNebula.addColorStop(0, 'rgba(56, 189, 248, 0.06)');
      centerNebula.addColorStop(0.5, 'rgba(99, 102, 241, 0.035)');
      centerNebula.addColorStop(1, 'rgba(2, 3, 8, 0)');
      ctx.fillStyle = centerNebula;
      ctx.fillRect(0, 0, width, height);

      const cx = width * 0.5;
      const cy = height * 0.48;

      // Subtle futuristic perspective warp-drift stars
      for (let i = 0; i < warpStars.length; i++) {
        const s = warpStars[i];
        if (!reducedMotion) {
          s.z -= 0.0014;
          if (s.z <= 0.05) s.z = 1;
        }
        const px = cx + (s.x * width * 0.9) / s.z;
        const py = cy + (s.y * height * 0.9) / s.z;
        if (px < -20 || px > width + 20 || py < -20 || py > height + 20) continue;

        const alpha = Math.min(0.68, (1 - s.z) * 0.78);
        const radius = s.size * (1.25 - s.z * 0.75);
        ctx.fillStyle =
          s.tint === 'cyan'
            ? `rgba(56, 189, 248, ${alpha})`
            : s.tint === 'indigo'
              ? `rgba(129, 140, 248, ${alpha})`
              : `rgba(226, 232, 240, ${alpha})`;
        ctx.beginPath();
        ctx.arc(px, py, radius, 0, Math.PI * 2);
        ctx.fill();
      }

      // Main Video-Inspired 4-Point Obsidian Star-Vortex Constellation
      const maxR = Math.max(width, height) * 0.68;
      const breathe = 1 + Math.sin(t * 0.011) * 0.038;
      const innerNodes: Array<{ x: number; y: number }> = [];

      for (let i = 0; i < dots.length; i++) {
        const d = dots[i];
        const angle = d.baseAngle + t * d.speed;
        const starCurve = 1 + 0.26 * Math.cos(angle * 4 - t * 0.004);
        const r = (72 + d.ring * maxR) * starCurve * breathe;
        const x = cx + Math.cos(angle) * r;
        const y = cy + Math.sin(angle) * r * 0.72;

        if (x < -14 || x > width + 14 || y < -14 || y > height + 14) continue;

        if (i < 60 && i % 2 === 0) {
          innerNodes.push({ x, y });
        }

        const twinkle = 0.74 + 0.26 * Math.sin(t * 0.036 + i * 0.7);
        const a = Math.min(0.98, d.alpha * 1.24 * twinkle);

        if (d.tint === 'indigo') {
          ctx.fillStyle = `rgba(129, 140, 248, ${a})`;
        } else if (d.tint === 'cyan') {
          ctx.fillStyle = `rgba(56, 189, 248, ${a})`;
        } else if (d.tint === 'amber') {
          ctx.fillStyle = `rgba(251, 191, 36, ${a * 0.9})`;
        } else {
          ctx.fillStyle = `rgba(241, 245, 249, ${a})`;
        }

        ctx.beginPath();
        ctx.arc(x, y, d.size * 1.08, 0, Math.PI * 2);
        ctx.fill();

        // Soft luminous halo on hero star-dots
        if (d.size > 1.75 && twinkle > 0.84) {
          ctx.fillStyle =
            d.tint === 'cyan'
              ? `rgba(56, 189, 248, ${a * 0.28})`
              : `rgba(129, 140, 248, ${a * 0.28})`;
          ctx.beginPath();
          ctx.arc(x, y, d.size * 3.4, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // Delicate orbital constellation energy filaments across inner star nodes
      ctx.lineWidth = 0.75;
      for (let i = 0; i < innerNodes.length; i++) {
        for (let j = i + 1; j < innerNodes.length; j++) {
          const dx = innerNodes[i].x - innerNodes[j].x;
          const dy = innerNodes[i].y - innerNodes[j].y;
          const dist = Math.hypot(dx, dy);
          if (dist < 145) {
            const lineAlpha = (1 - dist / 145) * 0.2;
            ctx.strokeStyle = `rgba(129, 140, 248, ${lineAlpha})`;
            ctx.beginPath();
            ctx.moveTo(innerNodes[i].x, innerNodes[i].y);
            ctx.lineTo(innerNodes[j].x, innerNodes[j].y);
            ctx.stroke();
          }
        }
      }

      // Subtle concentric orbital radar rings framing the deep-space cockpit
      ctx.strokeStyle = 'rgba(125, 211, 252, 0.06)';
      ctx.lineWidth = 1;
      for (const mult of [0.22, 0.38, 0.56]) {
        ctx.beginPath();
        ctx.ellipse(cx, cy, width * mult * breathe, height * mult * 0.85 * breathe, 0, 0, Math.PI * 2);
        ctx.stroke();
      }

      if (!reducedMotion) {
        rafId = window.requestAnimationFrame(draw);
      }
    };

    draw();
    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="fixed inset-0 -z-10 pointer-events-none"
    />
  );
}
