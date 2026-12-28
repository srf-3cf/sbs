import type { Receipt } from '../types/store';

export function formatNumberFa(num: number): string {
  return new Intl.NumberFormat('fa-IR').format(Math.round(num));
}

export function formatToman(amount: number): string {
  return `${formatNumberFa(amount)} تومان`;
}

export function formatDateTimeFa(iso: string): string {
  const date = new Date(iso);
  try {
    return new Intl.DateTimeFormat('fa-IR', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      calendar: 'persian',
    }).format(date);
  } catch {
    return new Intl.DateTimeFormat('fa-IR', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    }).format(date);
  }
}

export function toEnglishDigits(input: string): string {
  return input
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 1776))
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 1632));
}

export function formatCardNumber(value: string): string {
  const digits = toEnglishDigits(value).replace(/\D/g, '').slice(0, 16);
  const parts = digits.match(/.{1,4}/g);
  return parts ? parts.join(' - ') : '';
}

export function maskCardNumber(digitsRaw: string): string {
  const digits = toEnglishDigits(digitsRaw).replace(/\D/g, '').padEnd(16, '0');
  return `${digits.slice(0, 4)}-****-****-${digits.slice(12, 16)}`;
}

const BANK_PREFIXES: Record<string, string> = {
  '603799': 'بانک ملی',
  '589210': 'بانک سپه',
  '627648': 'بانک توسعه صادرات',
  '627961': 'بانک صنعت و معدن',
  '603770': 'بانک کشاورزی',
  '628023': 'بانک مسکن',
  '627760': 'پست بانک',
  '502908': 'بانک توسعه تعاون',
  '627412': 'بانک اقتصاد نوین',
  '622106': 'بانک پارسیان',
  '502229': 'بانک پاسارگاد',
  '627488': 'بانک کارآفرین',
  '621986': 'بانک سامان',
  '639346': 'بانک سینا',
  '639607': 'بانک سرمایه',
  '504706': 'بانک شهر',
  '502938': 'بانک دی',
  '603769': 'بانک صادرات',
  '610433': 'بانک ملت',
  '627353': 'بانک تجارت',
  '589463': 'بانک رفاه',
  '639370': 'بانک مهر اقتصاد',
  '606373': 'بانک قرض‌الحسنه مهر',
  '621996': 'بلوبانک (سامان)',
};

export function detectIranianBank(cardInput: string): string | null {
  const digits = toEnglishDigits(cardInput).replace(/\D/g, '');
  if (digits.length < 6) return null;
  return BANK_PREFIXES[digits.slice(0, 6)] ?? 'کارت عضو شتاب';
}

function getPersianYyMmDd(date: Date): string {
  try {
    const parts = new Intl.DateTimeFormat('en-US-u-ca-persian', {
      year: '2-digit',
      month: '2-digit',
      day: '2-digit',
      timeZone: 'Asia/Tehran',
    }).formatToParts(date);
    const y = parts.find((p) => p.type === 'year')?.value ?? '';
    const m = parts.find((p) => p.type === 'month')?.value ?? '';
    const d = parts.find((p) => p.type === 'day')?.value ?? '';
    if (/^\d{2}$/.test(y) && /^\d{2}$/.test(m) && /^\d{2}$/.test(d)) {
      return `${y}${m}${d}`;
    }
  } catch {
    // Fallback below
  }
  const y = String(date.getFullYear()).slice(2);
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}${m}${d}`;
}

export function generateReceiptId(): string {
  const yymmdd = getPersianYyMmDd(new Date());
  const rand = Math.floor(10000 + Math.random() * 89999);
  return `SP-${yymmdd}-${rand}`;
}

export function formatReceiptNumber(
  receipt: Pick<Receipt, 'id' | 'receiptNumber' | 'createdAt' | 'trackingCode'>
): string {
  if (receipt.receiptNumber && receipt.receiptNumber.trim()) {
    return receipt.receiptNumber.trim();
  }
  if (!receipt.id.startsWith('rcp_')) {
    return receipt.id;
  }
  const parsedDate = new Date(receipt.createdAt);
  const yymmdd = getPersianYyMmDd(Number.isNaN(parsedDate.getTime()) ? new Date() : parsedDate);
  const hexSeed = parseInt(receipt.id.replace(/^rcp_/, '').slice(0, 8), 16);
  const fallbackSeed = Number(receipt.trackingCode.slice(-5)) || 0;
  const seed = Number.isFinite(hexSeed) && hexSeed > 0 ? hexSeed : fallbackSeed;
  const suffix = String((seed % 90000) + 10000);
  return `SP-${yymmdd}-${suffix}`;
}

export function generateTrackingCode(): string {
  return String(Math.floor(1000000000 + Math.random() * 8999999999));
}

export function buildReceiptPlainText(receipt: Receipt): string {
  const displayNo = formatReceiptNumber(receipt);
  const lines: string[] = [
    receipt.storeName,
    `شماره رسید: ${displayNo}`,
    `کد پیگیری: ${receipt.trackingCode}`,
    `تاریخ: ${formatDateTimeFa(receipt.createdAt)}`,
    '────────────────────────',
  ];

  receipt.items.forEach((item) => {
    lines.push(
      `${item.product.name} × ${formatNumberFa(item.quantity)} — ${formatToman(
        item.product.price * item.quantity
      )}`
    );
  });

  lines.push('────────────────────────');
  lines.push(`جمع کالاها: ${formatToman(receipt.subtotal)}`);
  if (receipt.discountAmount > 0) {
    lines.push(`تخفیف (${receipt.discountCode ?? ''}): -${formatToman(receipt.discountAmount)}`);
  }
  if (receipt.vatEnabled && receipt.vatAmount > 0) {
    lines.push(`مالیات ارزش افزوده (۱۰٪): ${formatToman(receipt.vatAmount)}`);
  }
  lines.push(`مبلغ پرداخت‌شده: ${formatToman(receipt.total)}`);
  lines.push(`روش پرداخت: ${receipt.paymentLabel}`);
  if (receipt.cardMasked) {
    lines.push(`کارت: ${receipt.cardMasked}`);
  }
  lines.push('از خرید شما سپاسگزاریم.');
  return lines.join('\n');
}

export function playScanBeep(success = true): void {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = success ? 'sine' : 'triangle';
    osc.frequency.setValueAtTime(success ? 1320 : 320, ctx.currentTime);
    if (success) {
      osc.frequency.exponentialRampToValueAtTime(1760, ctx.currentTime + 0.055);
    }
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.14);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.15);
    setTimeout(() => {
      ctx.close().catch(() => {});
    }, 250);
  } catch {
    // Ignore audio context restrictions
  }
}

export function downloadReceiptAsPng(receipt: Receipt): void {
  const width = 760;
  const headerH = 220;
  const rowH = 56;
  const itemsH = Math.max(receipt.items.length, 1) * rowH + 54;
  const totalsH = 230;
  const footerH = 140;
  const height = headerH + itemsH + totalsH + footerH;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  // White paper background
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, width, height);

  // Top emerald-to-saffron accent bar
  const topGrad = ctx.createLinearGradient(0, 0, width, 0);
  topGrad.addColorStop(0, '#0B5D47');
  topGrad.addColorStop(0.55, '#137C5E');
  topGrad.addColorStop(1, '#C8821D');
  ctx.fillStyle = topGrad;
  ctx.fillRect(0, 0, width, 14);

  const fontMain = '"Vazirmatn", sans-serif';
  const fontMono = '"JetBrains Mono", monospace';
  ctx.direction = 'rtl';
  ctx.textAlign = 'center';

  // Store title
  ctx.fillStyle = '#14211C';
  ctx.font = `700 32px ${fontMain}`;
  ctx.fillText(receipt.storeName, width / 2, 74);

  ctx.fillStyle = '#0B5D47';
  ctx.font = `600 20px ${fontMain}`;
  ctx.fillText('رسید دیجیتال خرید · پرداخت موفق', width / 2, 112);

  // Meta grid
  ctx.fillStyle = '#5B645E';
  ctx.font = `400 18px ${fontMain}`;
  ctx.fillText(`تاریخ: ${formatDateTimeFa(receipt.createdAt)}`, width / 2, 152);

  ctx.direction = 'ltr';
  ctx.font = `500 16px ${fontMono}`;
  ctx.fillStyle = '#2E3C36';
  const displayNo = formatReceiptNumber(receipt);
  ctx.fillText(`Receipt: ${displayNo}   ·   Ref: ${receipt.trackingCode}`, width / 2, 186);

  // Dashed divider
  const drawDashed = (y: number) => {
    ctx.save();
    ctx.strokeStyle = '#D6CEC0';
    ctx.lineWidth = 2;
    ctx.setLineDash([8, 6]);
    ctx.beginPath();
    ctx.moveTo(42, y);
    ctx.lineTo(width - 42, y);
    ctx.stroke();
    ctx.restore();
  };

  drawDashed(214);

  // Items header
  let y = 258;
  ctx.direction = 'rtl';
  ctx.fillStyle = '#5B645E';
  ctx.font = `600 17px ${fontMain}`;
  ctx.textAlign = 'right';
  ctx.fillText('نام کالا', width - 48, y);
  ctx.textAlign = 'center';
  ctx.fillText('تعداد', 260, y);
  ctx.textAlign = 'left';
  ctx.fillText('مبلغ', 48, y);

  y += 18;
  ctx.strokeStyle = '#E6DFD3';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(42, y);
  ctx.lineTo(width - 42, y);
  ctx.stroke();

  y += 38;
  receipt.items.forEach((item) => {
    ctx.fillStyle = '#14211C';
    ctx.font = `600 19px ${fontMain}`;
    ctx.textAlign = 'right';
    ctx.fillText(`${item.product.name}`, width - 48, y);

    ctx.fillStyle = '#5B645E';
    ctx.font = `400 15px ${fontMain}`;
    ctx.fillText(`${item.product.brand} · فی ${formatNumberFa(item.product.price)}`, width - 48, y + 22);

    ctx.fillStyle = '#14211C';
    ctx.font = `600 19px ${fontMain}`;
    ctx.textAlign = 'center';
    ctx.fillText(formatNumberFa(item.quantity), 260, y + 8);

    ctx.textAlign = 'left';
    ctx.fillText(formatToman(item.product.price * item.quantity), 48, y + 8);
    y += rowH;
  });

  drawDashed(y + 10);
  y += 50;

  // Totals
  const drawRow = (label: string, val: string, bold = false, color = '#14211C') => {
    ctx.fillStyle = bold ? color : '#5B645E';
    ctx.font = `${bold ? '700 24px' : '400 19px'} ${fontMain}`;
    ctx.textAlign = 'right';
    ctx.fillText(label, width - 48, y);
    ctx.fillStyle = color;
    ctx.textAlign = 'left';
    ctx.fillText(val, 48, y);
    y += bold ? 46 : 36;
  };

  drawRow('جمع کل کالاها', formatToman(receipt.subtotal));
  if (receipt.discountAmount > 0) {
    drawRow(`تخفیف (${receipt.discountCode ?? ''})`, `- ${formatToman(receipt.discountAmount)}`, false, '#0B5D47');
  }
  if (receipt.vatEnabled && receipt.vatAmount > 0) {
    drawRow('مالیات بر ارزش افزوده (۱۰٪)', formatToman(receipt.vatAmount));
  }

  y += 8;
  drawRow('مبلغ پرداخت‌شده', formatToman(receipt.total), true, '#0B5D47');

  drawDashed(y + 4);
  y += 44;

  // Payment meta
  ctx.direction = 'rtl';
  ctx.textAlign = 'center';
  ctx.fillStyle = '#2E3C36';
  ctx.font = `500 18px ${fontMain}`;
  const methodText = receipt.cardMasked
    ? `${receipt.paymentLabel} (${receipt.bankName ?? ''}) · ${receipt.cardMasked}`
    : receipt.paymentLabel;
  ctx.fillText(methodText, width / 2, y);

  y += 44;
  ctx.fillStyle = '#5B645E';
  ctx.font = `400 17px ${fontMain}`;
  ctx.fillText('از خرید شما سپاسگزاریم · پایانه ' + receipt.terminalId, width / 2, y);

  const link = document.createElement('a');
  link.download = `receipt-${displayNo}.png`;
  link.href = canvas.toDataURL('image/png');
  link.click();
}
