import { memo } from 'react';

type Scene = 'sunny' | 'partly-cloudy' | 'cloudy' | 'rainy' | 'snowy' | 'stormy';

function codeToScene(code: number): Scene {
  if (code === 0) return 'sunny';
  if (code <= 3) return 'partly-cloudy';
  if (code === 45 || code === 48) return 'cloudy';
  if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82)) return 'rainy';
  if (code >= 71 && code <= 77) return 'snowy';
  if (code >= 95) return 'stormy';
  return 'cloudy';
}

// Cloud paths for 100×65 viewBox
const CLOUD = 'M 18 46 Q 16 36 25 33 Q 27 23 38 25 Q 42 15 53 17 Q 63 14 67 25 Q 76 23 78 33 Q 85 34 83 46 Z';
const CLOUD_SM = 'M 5 40 Q 3 32 11 30 Q 13 23 21 24 Q 24 17 32 18 Q 40 16 42 23 Q 49 22 50 30 Q 54 31 52 40 Z';

const KEYFRAMES = `
  @keyframes wx-spin { to { transform: rotate(360deg); } }
  @keyframes wx-pulse { 0%,100% { transform: scale(1); } 50% { transform: scale(1.12); } }
  @keyframes wx-float-a { 0%,100% { transform: translateX(0px); } 50% { transform: translateX(5px); } }
  @keyframes wx-float-b { 0%,100% { transform: translateX(0px); } 50% { transform: translateX(-4px); } }
  @keyframes wx-rain { 0% { transform: translateY(0px); opacity: 1; } 100% { transform: translateY(13px); opacity: 0; } }
  @keyframes wx-snow { 0% { transform: translate(0px, 0px); opacity: .9; } 100% { transform: translate(-3px, 15px); opacity: 0; } }
  @keyframes wx-bolt { 0%,75%,100% { opacity: 0; } 78%,94% { opacity: 1; } }
`;

function SunRays({ cx, cy, r1, r2, color }: { cx: number; cy: number; r1: number; r2: number; color: string }) {
  return (
    <>
      {Array.from({ length: 8 }, (_, i) => {
        const a = (i * 45 * Math.PI) / 180;
        return (
          <line key={i}
            x1={cx + Math.cos(a) * r1} y1={cy + Math.sin(a) * r1}
            x2={cx + Math.cos(a) * r2} y2={cy + Math.sin(a) * r2}
            stroke={color} strokeWidth="2.5" strokeLinecap="round"
          />
        );
      })}
    </>
  );
}

function Sunny() {
  return (
    <>
      <g style={{ transformBox: 'fill-box', transformOrigin: 'center', animation: 'wx-spin 22s linear infinite' } as React.CSSProperties}>
        <SunRays cx={50} cy={33} r1={16} r2={23} color="rgba(255,205,70,.9)" />
      </g>
      <circle cx="50" cy="33" r="11" fill="rgba(255,200,60,1)"
        style={{ transformBox: 'fill-box', transformOrigin: 'center', animation: 'wx-pulse 3.5s ease-in-out infinite' } as React.CSSProperties}
      />
    </>
  );
}

function PartlyCloudy() {
  return (
    <>
      <g style={{ transformBox: 'fill-box', transformOrigin: 'center', animation: 'wx-spin 22s linear infinite' } as React.CSSProperties}>
        <SunRays cx={30} cy={25} r1={11} r2={16} color="rgba(255,205,70,.7)" />
      </g>
      <circle cx="30" cy="25" r="8" fill="rgba(255,200,60,.85)" />
      <g style={{ animation: 'wx-float-a 4s ease-in-out infinite' }}>
        <path d={CLOUD} fill="rgba(255,255,255,.92)" />
      </g>
    </>
  );
}

function Cloudy() {
  return (
    <>
      <g style={{ animation: 'wx-float-b 5.5s ease-in-out infinite' }}>
        <path d={CLOUD_SM} fill="rgba(195,195,215,.65)" />
      </g>
      <g style={{ animation: 'wx-float-a 3.5s ease-in-out infinite' }}>
        <path d={CLOUD} fill="rgba(235,235,250,.93)" />
      </g>
    </>
  );
}

const RAIN_XS = [28, 37, 46, 55, 64, 73];
const RAIN_DELAYS = ['0s', '.22s', '.44s', '.11s', '.33s', '.55s'];

function Rainy({ dark = false }: { dark?: boolean }) {
  const cloudFill = dark ? 'rgba(80,80,110,.97)' : 'rgba(148,148,185,.95)';
  return (
    <>
      <g style={{ animation: 'wx-float-a 4s ease-in-out infinite' }}>
        <path d={CLOUD} fill={cloudFill} />
      </g>
      {RAIN_XS.map((x, i) => (
        <line key={x} x1={x} y1="50" x2={x - 2} y2="61"
          stroke="rgba(150,210,255,.9)" strokeWidth="1.5" strokeLinecap="round"
          style={{ animation: `wx-rain 1.1s linear ${RAIN_DELAYS[i]} infinite` }}
        />
      ))}
    </>
  );
}

const FLAKE_XS = [33, 42, 51, 60, 69];
const FLAKE_DELAYS = ['0s', '.4s', '.8s', '.2s', '.6s'];

function Snowy() {
  return (
    <>
      <g style={{ animation: 'wx-float-a 4s ease-in-out infinite' }}>
        <path d={CLOUD} fill="rgba(210,220,240,.93)" />
      </g>
      {FLAKE_XS.map((x, i) => (
        <circle key={x} cx={x} cy="50" r="2.5" fill="rgba(225,235,255,.95)"
          style={{ animation: `wx-snow 2s ease-in ${FLAKE_DELAYS[i]} infinite` }}
        />
      ))}
    </>
  );
}

function Stormy() {
  return (
    <>
      <g style={{ animation: 'wx-float-a 4s ease-in-out infinite' }}>
        <path d={CLOUD} fill="rgba(75,75,105,.97)" />
      </g>
      {[30, 40, 52, 62].map((x, i) => (
        <line key={x} x1={x} y1="50" x2={x - 2} y2="60"
          stroke="rgba(140,190,255,.8)" strokeWidth="1.5" strokeLinecap="round"
          style={{ animation: `wx-rain 1.05s linear ${(i * 0.18).toFixed(2)}s infinite` }}
        />
      ))}
      <polyline points="56,46 49,57 54,57 47,65"
        fill="none" stroke="rgba(255,240,80,1)" strokeWidth="2.5" strokeLinejoin="round"
        style={{ animation: 'wx-bolt 2.5s ease-in-out .8s infinite' }}
      />
    </>
  );
}

interface WeatherAnimationProps {
  weatherCode: number;
  width?: number;
  height?: number;
}

function WeatherAnimation({ weatherCode, width = 100, height = 65 }: WeatherAnimationProps) {
  const scene = codeToScene(weatherCode);
  return (
    <div className="pointer-events-none select-none">
      <style dangerouslySetInnerHTML={{ __html: KEYFRAMES }} />
      <svg viewBox="0 0 100 65" width={width} height={height} aria-hidden="true" overflow="visible">
        {scene === 'sunny' && <Sunny />}
        {scene === 'partly-cloudy' && <PartlyCloudy />}
        {scene === 'cloudy' && <Cloudy />}
        {scene === 'rainy' && <Rainy />}
        {scene === 'snowy' && <Snowy />}
        {scene === 'stormy' && <Stormy />}
      </svg>
    </div>
  );
}

export default memo(WeatherAnimation);
