import * as XLSX from 'xlsx';
import type { ProductCategory } from '../types/store';
import { toEnglishDigits } from './format';
import { VALID_CATEGORIES, validateProductInput } from '../services/storeDb';

export interface ParsedExcelProduct {
  rowNumber: number;
  barcode: string;
  name: string;
  brand: string;
  category: ProductCategory;
  unit: string;
  price: number;
  stock: number;
  sku: string;
  description: string;
  isActive: boolean;
}

export interface ExcelParseError {
  rowNumber: number;
  message: string;
}

export interface ExcelParseResult {
  validRows: ParsedExcelProduct[];
  errors: ExcelParseError[];
  totalRows: number;
}

export const MAX_EXCEL_PRODUCTS = 1000;

function generateEan13(): string {
  const body = '626' + String(Math.floor(100000000 + Math.random() * 899999999));
  let sum = 0;
  for (let i = 0; i < 12; i += 1) {
    const digit = Number(body[i]) || 0;
    sum += i % 2 === 0 ? digit : digit * 3;
  }
  const check = (10 - (sum % 10)) % 10;
  return body + String(check);
}

function normalizeHeaderKey(key: string): string {
  return toEnglishDigits(key)
    .trim()
    .toLowerCase()
    .replace(/[\u200c\u200f\s_\-()./]+/g, '');
}

const HEADER_ALIASES: Record<keyof Omit<ParsedExcelProduct, 'rowNumber'>, string[]> = {
  barcode: ['بارکد', 'شمارهبارکد', 'کدبارکد', 'بارکدکالا', 'barcode', 'ean', 'ean13', 'gtin', 'code'],
  name: [
    'نامکالا',
    'نام',
    'عنوان',
    'عنوانکالا',
    'اسم',
    'اسمکالا',
    'کالا',
    'ناممحصول',
    'محصول',
    'شرحکالا',
    'name',
    'title',
    'product',
    'productname',
  ],
  brand: ['برند', 'مارک', 'تولیدکننده', 'شرکت', 'سازنده', 'brand'],
  category: ['دسته', 'دسته‌بندی', 'دستهبندی', 'گروه', 'گروهکالا', 'category', 'cat'],
  unit: ['واحد', 'وزن', 'مقدار', 'بسته‌بندی', 'بستهبندی', 'واحدشمارش', 'unit', 'size'],
  price: [
    'قیمت',
    'قیمتتومان',
    'قیمتبهتومان',
    'قیمتفروش',
    'قیمتکالا',
    'قیمتواحد',
    'فی',
    'مبلغ',
    'price',
    'unitprice',
    'toman',
  ],
  stock: ['موجودی', 'موجودیانبار', 'تعداد', 'تعدادموجودی', 'انبار', 'stock', 'qty', 'quantity'],
  sku: ['sku', 'کدانبار', 'کدکالا', 'کدداخلی'],
  description: ['توضیحات', 'توضیح', 'شرح', 'یادداشت', 'description', 'desc', 'notes'],
  isActive: ['فعال', 'وضعیت', 'وضعیتفعال', 'active', 'isactive', 'status'],
};

const ALL_KNOWN_HEADERS = new Set(
  Object.values(HEADER_ALIASES)
    .flat()
    .map((h) => normalizeHeaderKey(h))
);

function pickCell(normalizedRow: Map<string, unknown>, field: keyof typeof HEADER_ALIASES): unknown {
  const aliases = HEADER_ALIASES[field];
  for (const alias of aliases) {
    const normAlias = normalizeHeaderKey(alias);
    if (normalizedRow.has(normAlias)) {
      return normalizedRow.get(normAlias);
    }
  }
  return undefined;
}

function normalizeCategory(raw: unknown): ProductCategory {
  const text = typeof raw === 'string' ? raw.trim() : '';
  if (!text) return 'خواربار';
  if ((VALID_CATEGORIES as string[]).includes(text)) {
    return text as ProductCategory;
  }
  if (/لبن|شیر|ماست|پنیر|کره|خامه|دوغ/.test(text)) return 'لبنیات';
  if (/نوش|آب|چای|قهوه|نوشابه|دلستر|آبمیوه/.test(text)) return 'نوشیدنی';
  if (/خوار|برنج|روغن|ماکارونی|رب|قند|شکر|حبوبات|آرد/.test(text)) return 'خواربار';
  if (/تنقل|چیپس|پفک|شکلات|بیسکو|کیک|آجیل|پاستیل/.test(text)) return 'تنقلات';
  if (/بهداشت|شوینده|شامپو|صابون|دستمال|مسواک|خمیر/.test(text)) return 'بهداشتی';
  if (/نان|صبحانه|عسل|مربا|تخم|حلوا/.test(text)) return 'نان و صبحانه';
  return 'سایر';
}

function parseNumericCell(raw: unknown): number {
  if (typeof raw === 'number') return raw;
  if (typeof raw === 'string') {
    const cleaned = toEnglishDigits(raw)
      .replace(/[,٬،\sتومانریال]/g, '')
      .replace(/[^0-9.-]/g, '');
    if (!cleaned) return NaN;
    return Number(cleaned);
  }
  return NaN;
}

function parseBooleanCell(raw: unknown): boolean {
  if (raw === undefined || raw === null || raw === '') return true;
  if (typeof raw === 'boolean') return raw;
  if (typeof raw === 'number') return raw !== 0;
  const text = toEnglishDigits(String(raw)).trim().toLowerCase();
  if (['false', '0', 'no', 'inactive', 'خیر', 'غیرفعال', 'نه'].includes(text)) {
    return false;
  }
  return true;
}

function extractRowsWithSmartHeader(sheet: XLSX.WorkSheet): {
  headerRowOffset: number;
  rows: Array<Record<string, unknown>>;
} {
  const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
    header: 1,
    defval: '',
    raw: true,
  });

  if (matrix.length === 0) {
    return { headerRowOffset: 0, rows: [] };
  }

  let bestHeaderIdx = 0;
  let bestScore = 0;
  const searchLimit = Math.min(matrix.length, 6);
  for (let r = 0; r < searchLimit; r += 1) {
    const row = Array.isArray(matrix[r]) ? matrix[r] : [];
    let score = 0;
    for (const cell of row) {
      const norm = normalizeHeaderKey(String(cell ?? ''));
      if (norm && ALL_KNOWN_HEADERS.has(norm)) score += 1;
    }
    if (score > bestScore) {
      bestScore = score;
      bestHeaderIdx = r;
    }
  }

  const headerRow = Array.isArray(matrix[bestHeaderIdx]) ? matrix[bestHeaderIdx] : [];
  const headers = headerRow.map((cell, colIdx) => {
    const text = String(cell ?? '').trim();
    return text || `col_${colIdx}`;
  });

  const rows: Array<Record<string, unknown>> = [];
  for (let r = bestHeaderIdx + 1; r < matrix.length; r += 1) {
    const dataRow = Array.isArray(matrix[r]) ? matrix[r] : [];
    const obj: Record<string, unknown> = {};
    let hasValue = false;
    for (let c = 0; c < headers.length; c += 1) {
      const val = dataRow[c] ?? '';
      if (val !== '' && val !== null && val !== undefined) hasValue = true;
      obj[headers[c]] = val;
    }
    if (hasValue) rows.push(obj);
  }

  return { headerRowOffset: bestHeaderIdx + 1, rows };
}

export async function parseExcelProductsFile(file: File): Promise<ExcelParseResult> {
  const buffer = await file.arrayBuffer();
  const workbook = XLSX.read(buffer, { type: 'array' });
  const firstSheetName = workbook.SheetNames[0];
  if (!firstSheetName) {
    throw new Error('فایل اکسل خالی است یا شیت معتبری ندارد.');
  }
  const sheet = workbook.Sheets[firstSheetName];
  const { headerRowOffset, rows: rawRows } = extractRowsWithSmartHeader(sheet);

  if (rawRows.length === 0) {
    throw new Error('هیچ ردیف کالایی در فایل اکسل پیدا نشد.');
  }
  if (rawRows.length > MAX_EXCEL_PRODUCTS) {
    throw new Error(`حداکثر ${MAX_EXCEL_PRODUCTS} کالا در هر فایل اکسل قابل ورود یکجا است.`);
  }

  const validRows: ParsedExcelProduct[] = [];
  const errors: ExcelParseError[] = [];
  const seenBarcodes = new Set<string>();

  rawRows.forEach((rawRow, index) => {
    const rowNumber = headerRowOffset + index + 1;
    const normalizedMap = new Map<string, unknown>();
    for (const [k, v] of Object.entries(rawRow)) {
      normalizedMap.set(normalizeHeaderKey(k), v);
    }

    const rawBarcode = pickCell(normalizedMap, 'barcode');
    const hasExplicitBarcode =
      rawBarcode !== undefined && rawBarcode !== null && String(rawBarcode).trim() !== '';
    let barcode = hasExplicitBarcode
      ? toEnglishDigits(String(rawBarcode)).trim().replace(/\s+/g, '')
      : generateEan13();

    while (!hasExplicitBarcode && seenBarcodes.has(barcode)) {
      barcode = generateEan13();
    }

    const nameRaw = pickCell(normalizedMap, 'name');
    const name = nameRaw !== undefined && nameRaw !== null ? String(nameRaw).trim() : '';
    const brandRaw = pickCell(normalizedMap, 'brand');
    const brand =
      brandRaw !== undefined && brandRaw !== null && String(brandRaw).trim()
        ? String(brandRaw).trim()
        : 'متفرقه';
    const category = normalizeCategory(pickCell(normalizedMap, 'category'));
    const unitRaw = pickCell(normalizedMap, 'unit');
    const unit =
      unitRaw !== undefined && unitRaw !== null && String(unitRaw).trim()
        ? String(unitRaw).trim()
        : '۱ عدد';
    const priceNum = Math.round(parseNumericCell(pickCell(normalizedMap, 'price')));
    const stockRaw = pickCell(normalizedMap, 'stock');
    const stockNum =
      stockRaw === undefined || stockRaw === null || String(stockRaw).trim() === ''
        ? 50
        : Math.round(parseNumericCell(stockRaw));
    const skuRaw = pickCell(normalizedMap, 'sku');
    const sku =
      skuRaw !== undefined && skuRaw !== null
        ? toEnglishDigits(String(skuRaw)).trim()
        : '';
    const descRaw = pickCell(normalizedMap, 'description');
    const description =
      descRaw !== undefined && descRaw !== null ? String(descRaw).trim() : '';
    const isActive = parseBooleanCell(pickCell(normalizedMap, 'isActive'));

    if (!name && Number.isNaN(priceNum) && !hasExplicitBarcode) {
      return;
    }

    if (seenBarcodes.has(barcode)) {
      errors.push({
        rowNumber,
        message: `بارکد تکراری (${barcode}) در ردیف ${rowNumber}`,
      });
      return;
    }

    const candidate: ParsedExcelProduct = {
      rowNumber,
      barcode,
      name,
      brand,
      category,
      unit,
      price: priceNum,
      stock: stockNum,
      sku,
      description,
      isActive,
    };

    const validationError = validateProductInput(candidate);
    if (validationError) {
      errors.push({
        rowNumber,
        message: `ردیف ${rowNumber}${name ? ` (${name})` : ''}: ${validationError}`,
      });
      return;
    }

    seenBarcodes.add(barcode);
    validRows.push(candidate);
  });

  return {
    validRows,
    errors,
    totalRows: rawRows.length,
  };
}

export function downloadExcelProductTemplate(): void {
  const rows = [
    [
      'بارکد',
      'نام کالا',
      'برند',
      'دسته',
      'واحد',
      'قیمت',
      'موجودی',
      'SKU',
      'توضیحات',
      'فعال',
    ],
    [
      '6260123400101',
      'شیر کم‌چرب استریل',
      'کاله',
      'لبنیات',
      '۱ لیتر',
      48000,
      40,
      'SKU-MILK01',
      'شیر تازه پاستوریزه',
      'فعال',
    ],
    [
      '6260123400102',
      'چای سیاه ممتاز',
      'گلستان',
      'نوشیدنی',
      '۵۰۰ گرم',
      185000,
      25,
      'SKU-TEA02',
      'چای معطر ارل گری',
      'فعال',
    ],
  ];

  const ws = XLSX.utils.aoa_to_sheet(rows);
  ws['!cols'] = [
    { wch: 16 },
    { wch: 24 },
    { wch: 14 },
    { wch: 14 },
    { wch: 12 },
    { wch: 12 },
    { wch: 10 },
    { wch: 14 },
    { wch: 26 },
    { wch: 10 },
  ];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'کالاها');
  XLSX.writeFile(wb, 'scanpay-products-template.xlsx');
}
