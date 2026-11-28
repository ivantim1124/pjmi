import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeText, fullWidthToHalfWidth, normalizeSpaces, stripBlankLines } from '../src/lib/text-metrics.ts';
import { toTraditionalChineseCurrency } from '../src/lib/twd-words.ts';
import { formatRocDate, paginateLegalLetterText } from '../src/lib/legal-letter-grid.ts';
import { buildQrPayload } from '../src/lib/qr-payload.ts';

test('analyzeText counts CJK, English words, lines, paragraphs and bytes accurately', () => {
  const sample = 'Hello world!\n鎮高機研 PJMI 2026。\n\n測試文字計數 123。';
  const res = analyzeText(sample);
  assert.equal(res.hanChars, 10);
  assert.equal(res.englishWords, 3);
  assert.equal(res.digits, 7);
  assert.equal(res.lines, 4);
  assert.equal(res.paragraphs, 3);
  assert.ok(res.utf8Bytes > res.totalChars);
  assert.ok(res.readingSeconds >= 1);

  assert.equal(normalizeSpaces('  a   b \n  c '), 'a b\nc');
  assert.equal(stripBlankLines('a\n\n  \nb'), 'a\nb');
  assert.equal(fullWidthToHalfWidth('ＡＢＣ　１２３'), 'ABC 123');
});

test('toTraditionalChineseCurrency formats TWD amounts accurately', () => {
  assert.equal(toTraditionalChineseCurrency(0), '零元整');
  assert.equal(toTraditionalChineseCurrency(10), '壹拾元整');
  assert.equal(toTraditionalChineseCurrency(105), '壹佰零伍元整');
  assert.equal(toTraditionalChineseCurrency(1050), '壹仟零伍拾元整');
  assert.equal(toTraditionalChineseCurrency(10050), '壹萬零伍拾元整');
  assert.equal(toTraditionalChineseCurrency(100000), '壹拾萬元整');
  assert.equal(toTraditionalChineseCurrency(100000000), '壹億元整');
  assert.equal(toTraditionalChineseCurrency(123456), '壹拾貳萬參仟肆佰伍拾陸元整');
});

test('paginateLegalLetterText creates 20x10 pages and formats ROC dates', () => {
  assert.equal(formatRocDate('2026-11-28'), '中華民國 115 年 11 月 28 日');
  const pages = paginateLegalLetterText('第一段內容。\n第二段內容。', true);
  assert.equal(pages.length, 1);
  assert.equal(pages[0].rows.length, 10);
  assert.equal(pages[0].rows[0].length, 20);
  assert.equal(pages[0].rows[0][0], '　');
  assert.equal(pages[0].rows[0][1], '　');
  assert.equal(pages[0].rows[0][2], '第');
  assert.equal(pages[0].rows[1][2], '第');

  const longText = '字'.repeat(215);
  const multiPages = paginateLegalLetterText(longText, false);
  assert.equal(multiPages.length, 2);
  assert.equal(multiPages[0].pageNumber, 1);
  assert.equal(multiPages[1].pageNumber, 2);
});

test('buildQrPayload formats text, wifi, email and phone payloads', () => {
  assert.equal(buildQrPayload({ mode: 'text', text: ' https://pjmi.dpdns.org ' }), 'https://pjmi.dpdns.org');
  assert.equal(
    buildQrPayload({ mode: 'wifi', ssid: 'PJMI;Lab', password: 'pass\\word', encryption: 'WPA', hidden: true }),
    'WIFI:T:WPA;S:PJMI\\;Lab;P:pass\\\\word;H:true;;',
  );
  assert.equal(
    buildQrPayload({ mode: 'email', address: 'club@pjmi.dpdns.org', subject: 'Hello', body: '' }),
    'mailto:club@pjmi.dpdns.org?subject=Hello',
  );
  assert.equal(buildQrPayload({ mode: 'phone', number: '0912-345-678' }), 'tel:0912345678');
});
