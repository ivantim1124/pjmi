const DIGITS = ['零', '壹', '貳', '參', '肆', '伍', '陸', '柒', '捌', '玖'] as const;
const SMALL_UNITS = ['', '拾', '佰', '仟'] as const;
const BIG_UNITS = ['', '萬', '億', '兆'] as const;

export function toTraditionalChineseCurrency(amount: number): string {
  if (!Number.isFinite(amount) || amount < 0) return '金額無效';
  const whole = Math.floor(amount);
  if (whole === 0) return '零元整';
  if (whole > 999_999_999_999) return '金額超過支援上限';

  const raw = String(whole);
  const groups: string[] = [];
  for (let i = raw.length; i > 0; i -= 4) {
    groups.unshift(raw.slice(Math.max(0, i - 4), i));
  }

  let result = '';
  let needZeroBetweenGroups = false;

  for (let gIdx = 0; gIdx < groups.length; gIdx++) {
    const groupStr = groups[gIdx];
    const bigUnit = BIG_UNITS[groups.length - 1 - gIdx];
    const groupNum = Number(groupStr);

    if (groupNum === 0) {
      if (result.length > 0) needZeroBetweenGroups = true;
      continue;
    }

    if (needZeroBetweenGroups || (result.length > 0 && groupStr.length === 4 && groupStr[0] === '0')) {
      result += '零';
    }
    needZeroBetweenGroups = false;

    let groupText = '';
    let zeroPending = false;
    for (let i = 0; i < groupStr.length; i++) {
      const digit = Number(groupStr[i]);
      const unitPos = groupStr.length - 1 - i;
      if (digit === 0) {
        if (groupText.length > 0) zeroPending = true;
      } else {
        if (zeroPending) {
          groupText += '零';
          zeroPending = false;
        }
        groupText += DIGITS[digit] + SMALL_UNITS[unitPos];
      }
    }

    result += groupText + bigUnit;
  }

  return `${result}元整`;
}
