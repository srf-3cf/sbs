import { useMemo } from 'react';

interface BarcodeSvgProps {
  code: string;
  height?: number;
  showLabel?: boolean;
  className?: string;
}

// Deterministic EAN-13 bit encoder when valid 13 digits, fallback bar pattern otherwise
const L_CODES = [
  '0001101', '0011001', '0010011', '0111101', '0100011',
  '0110001', '0101111', '0111011', '0110111', '0001011',
];
const G_CODES = [
  '0100111', '0110011', '0011011', '0100001', '0011101',
  '0111001', '0000101', '0010001', '0001001', '0010111',
];
const R_CODES = [
  '1110010', '1100110', '1101100', '1000010', '1011100',
  '1001110', '1010000', '1000100', '1001000', '1110100',
];
const PARITY_MAP = [
  'LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG',
  'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL',
];

function computeEan13Bits(code13: string): string | null {
  if (!/^\d{13}$/.test(code13)) return null;
  const digits = code13.split('').map(Number);
  const first = digits[0];
  const parity = PARITY_MAP[first];
  let bits = '101'; // left guard
  for (let i = 1; i <= 6; i++) {
    bits += parity[i - 1] === 'L' ? L_CODES[digits[i]] : G_CODES[digits[i]];
  }
  bits += '01010'; // center guard
  for (let i = 7; i <= 12; i++) {
    bits += R_CODES[digits[i]];
  }
  bits += '101'; // right guard
  return bits;
}

export function computeEan13CheckDigit(first12: string): number {
  let sum = 0;
  for (let i = 0; i < 12; i++) {
    const n = Number(first12[i]);
    sum += i % 2 === 0 ? n : n * 3;
  }
  return (10 - (sum % 10)) % 10;
}

// Fallback Code-128 style visual bars for custom non-EAN codes
function computeFallbackBits(value: string): string {
  let bits = '1010';
  for (let i = 0; i < value.length; i++) {
    const c = value.charCodeAt(i);
    bits += ((c * 13 + i * 7) & 255).toString(2).padStart(8, '0').replace(/000/g, '010');
  }
  bits += '1011';
  return bits;
}

export default function BarcodeSvg({
  code,
  height = 56,
  showLabel = true,
  className = '',
}: BarcodeSvgProps) {
  const { rects, totalWidth } = useMemo(() => {
    const bits = computeEan13Bits(code) ?? computeFallbackBits(code);
    const barW = 2;
    const items: Array<{ x: number; w: number }> = [];
    let i = 0;
    while (i < bits.length) {
      if (bits[i] === '1') {
        let len = 0;
        while (i + len < bits.length && bits[i + len] === '1') {
          len++;
        }
        items.push({ x: i * barW, w: len * barW });
        i += len;
      } else {
        i++;
      }
    }
    return { rects: items, totalWidth: bits.length * barW };
  }, [code]);

  const quiet = 12;
  const viewWidth = totalWidth + quiet * 2;
  const svgHeight = showLabel ? height + 18 : height;

  return (
    <div className={`inline-flex flex-col items-center bg-white rounded-lg ${className}`} dir="ltr">
      <svg
        viewBox={`0 0 ${viewWidth} ${svgHeight}`}
        className="w-full h-auto max-w-[240px]"
        role="img"
        aria-label={`بارکد ${code}`}
      >
        <rect x="0" y="0" width={viewWidth} height={svgHeight} fill="#FFFFFF" />
        <g transform={`translate(${quiet}, 0)`} fill="#14211C">
          {rects.map((r, idx) => (
            <rect key={idx} x={r.x} y={0} width={r.w} height={height} />
          ))}
        </g>
        {showLabel && (
          <text
            x={viewWidth / 2}
            y={height + 14}
            textAnchor="middle"
            fill="#14211C"
            fontSize="12"
            fontFamily="JetBrains Mono, monospace"
            letterSpacing="1.6"
          >
            {code}
          </text>
        )}
      </svg>
    </div>
  );
}
