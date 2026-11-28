export const LEGAL_GRID_COLS = 20;
export const LEGAL_GRID_ROWS = 10;
export const LEGAL_CELLS_PER_PAGE = LEGAL_GRID_COLS * LEGAL_GRID_ROWS;

export type LegalLetterPage = {
  pageNumber: number;
  rows: string[][];
};

export type LegalLetterTemplate = {
  id: string;
  label: string;
  subject: string;
  body: string;
};

export const LEGAL_LETTER_TEMPLATES: LegalLetterTemplate[] = [
  {
    id: 'loan',
    label: '催告返還借款',
    subject: '請於文到七日內清償借款新臺幣壹拾萬元整事。',
    body: '緣台端於民國一一五年五月一日向本人借款新臺幣壹拾萬元整，並約定於同年十月三十一日全數清償。詎料屆期後經本人多次催討，台端仍遲未履行。\n茲特以本存證信函催告台端，務請於文到七日內將上開借款如數匯入本人帳戶，逾期未還，本人將依法追訴相關民刑事責任，絕不寬貸，請勿自誤。',
  },
  {
    id: 'lease',
    label: '租約到期／終止催告',
    subject: '通知終止租賃契約並請依約返還租賃物事。',
    body: '緣台端向本人承租坐落桃園市中壢區範例路一二三號之房屋，租期已於民國一一五年十一月十五日屆滿（或因積欠租金達二個月以上，經本人催告仍未給付）。\n特此通知台端依法終止雙方租賃契約，並請於文到十日內騰空遷讓並點交返還該屋及結清相關水電費用，以免涉訟。',
  },
  {
    id: 'defect',
    label: '商品瑕疵退換修催告',
    subject: '催告履行瑕疵擔保責任並辦理退貨退款事。',
    body: '本人於民國一一五年十一月十日向貴公司訂購設備乙台（訂單編號：PJMI-20261110），價金新臺幣參萬元整。惟收受後即發現主機無法正常開機運作，顯具重大瑕疵。\n本人已於收貨三日內通知貴公司客服並提供影片佐證，然迄未獲妥善處理。請貴公司於文到七日內派員收回瑕疵商品並全額退還價金，逾期將依法向消保主管機關申訴並提起訴訟。',
  },
  {
    id: 'blank',
    label: '空白自訂內文',
    subject: '',
    body: '',
  },
];

export function formatRocDate(isoDate: string): string {
  const match = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(isoDate.trim());
  if (!match) return '中華民國     年     月     日';
  const year = Number(match[1]) - 1911;
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year <= 0 || month < 1 || month > 12 || day < 1 || day > 31) {
    return '中華民國     年     月     日';
  }
  return `中華民國 ${year} 年 ${month} 月 ${day} 日`;
}

export function paginateLegalLetterText(rawText: string, indentParagraphs = true): LegalLetterPage[] {
  const normalized = rawText.replace(/\r\n/g, '\n');
  const paragraphs = normalized.split('\n');
  const allRows: string[][] = [];

  for (let pIdx = 0; pIdx < paragraphs.length; pIdx++) {
    const para = paragraphs[pIdx];
    const chars = Array.from(para);
    if (chars.length === 0) {
      allRows.push(Array(LEGAL_GRID_COLS).fill(''));
      continue;
    }

    const paddedChars =
      indentParagraphs && !para.startsWith('　') && !para.startsWith('  ')
        ? ['　', '　', ...chars]
        : chars;

    for (let offset = 0; offset < paddedChars.length; offset += LEGAL_GRID_COLS) {
      const slice = paddedChars.slice(offset, offset + LEGAL_GRID_COLS);
      while (slice.length < LEGAL_GRID_COLS) slice.push('');
      allRows.push(slice);
    }
  }

  if (allRows.length === 0) {
    allRows.push(Array(LEGAL_GRID_COLS).fill(''));
  }

  const totalPages = Math.max(1, Math.ceil(allRows.length / LEGAL_GRID_ROWS));
  const pages: LegalLetterPage[] = [];

  for (let pageIndex = 0; pageIndex < totalPages; pageIndex++) {
    const start = pageIndex * LEGAL_GRID_ROWS;
    const rows = allRows.slice(start, start + LEGAL_GRID_ROWS);
    while (rows.length < LEGAL_GRID_ROWS) {
      rows.push(Array(LEGAL_GRID_COLS).fill(''));
    }
    pages.push({
      pageNumber: pageIndex + 1,
      rows,
    });
  }

  return pages;
}
