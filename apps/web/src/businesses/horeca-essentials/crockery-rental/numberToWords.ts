// Helper to convert number to Indian English currency words
export function numberToIndianWords(num: number): string {
  if (!Number.isFinite(num) || num === 0) return 'Zero Rupees Only';

  const a = [
    '',
    'One',
    'Two',
    'Three',
    'Four',
    'Five',
    'Six',
    'Seven',
    'Eight',
    'Nine',
    'Ten',
    'Eleven',
    'Twelve',
    'Thirteen',
    'Fourteen',
    'Fifteen',
    'Sixteen',
    'Seventeen',
    'Eighteen',
    'Nineteen',
  ];
  const b = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

  const convertTwoDigits = (val: number): string => {
    const n = Math.floor(val);
    if (n <= 0) return '';
    if (n < 20) return a[n] || '';
    const tens = b[Math.floor(n / 10)] || '';
    const ones = n % 10 !== 0 ? ' ' + (a[n % 10] || '') : '';
    return tens + ones;
  };

  const convertBelowCrore = (val: number): string => {
    let n = Math.floor(val);
    if (n <= 0) return '';
    const lakh = Math.floor(n / 100000);
    n %= 100000;
    const thousand = Math.floor(n / 1000);
    n %= 1000;
    const hundred = Math.floor(n / 100);
    const rest = n % 100;

    let part = '';
    if (lakh > 0) part += convertTwoDigits(lakh) + ' Lakh ';
    if (thousand > 0) part += convertTwoDigits(thousand) + ' Thousand ';
    if (hundred > 0) part += (a[hundred] || '') + ' Hundred ';
    if (rest > 0) {
      if (part !== '') part += 'and ';
      part += convertTwoDigits(rest);
    }
    return part.trim();
  };

  const convertIntegerIndian = (val: number): string => {
    if (val <= 0) return '';
    const crore = Math.floor(val / 10000000);
    const belowCrore = val % 10000000;
    const parts: string[] = [];
    if (crore > 0) {
      parts.push(`${convertIntegerIndian(crore)} Crore`);
    }
    if (belowCrore > 0) {
      const lower = convertBelowCrore(belowCrore);
      if (parts.length > 0 && belowCrore < 100) {
        parts.push(`and ${lower}`);
      } else if (lower) {
        parts.push(lower);
      }
    }
    return parts.join(' ').trim();
  };

  const isNegative = num < 0;
  const totalPaise = Math.round(Math.abs(num) * 100);
  if (totalPaise === 0) return 'Zero Rupees Only';

  const rupees = Math.floor(totalPaise / 100);
  const paise = totalPaise % 100;

  const rupeeWords = rupees > 0 ? convertIntegerIndian(rupees) : 'Zero';
  const paiseStr = paise > 0 ? ` and ${convertTwoDigits(paise)} Paise` : '';
  const prefix = isNegative ? 'Minus ' : '';

  return `${prefix}${rupeeWords} Rupees${paiseStr} Only`;
}
